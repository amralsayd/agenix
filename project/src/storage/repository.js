import { randomUUID } from 'node:crypto';
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { AI_DEFAULTS } from '../domain/ai.js';
import { conflict, invalid, notFound } from '../domain/errors.js';
import { changesBetween } from '../domain/diff.js';
import { structureProblem } from '../domain/graph.js';
import { assertId, listIds, readJson, withLock, writeJson } from './json-store.js';

const now = () => new Date().toISOString();
/** Fills in what workflows saved by earlier releases did not have. */
export const upgrade = (w) => w && {
  ...w,
  input: { fileIds: [], ...w.input },
  agents: w.agents.map((a) => ({ components: [], ...a })),
  conditions: w.conditions ?? [],
};
const byNewest = (a, b) => b.updatedAt.localeCompare(a.updatedAt);

export function createRepository(dataDir) {
  const root = path.join(dataDir, 'projects');
  const projectDir = (pid) => path.join(root, assertId(pid));
  const projectFile = (pid) => path.join(projectDir(pid), 'project.json');
  const workflowsDir = (pid) => path.join(projectDir(pid), 'workflows');
  const workflowDir = (pid, wid) => path.join(workflowsDir(pid), assertId(wid));
  const workflowFile = (pid, wid) => path.join(workflowDir(pid, wid), 'workflow.json');
  const versionsDir = (pid, wid) => path.join(workflowDir(pid, wid), 'versions');
  const versionFile = (pid, wid, vid) => path.join(versionsDir(pid, wid), `${assertId(vid)}.json`);

  async function readAll(ids, read) {
    const items = await Promise.all(ids.map(read));
    return items.filter(Boolean);
  }

  async function getProject(pid) {
    const project = await readJson(projectFile(pid));
    return project ? { ...AI_DEFAULTS, ...project } : Promise.reject(notFound('المشروع'));
  }

  async function getWorkflow(pid, wid) {
    return upgrade(await readJson(workflowFile(pid, wid))) ?? Promise.reject(notFound('الآلية'));
  }

  async function saveVersion(workflow, name, kind, note = '') {
    const version = { id: randomUUID(), name, kind, ...(note && { note }), createdAt: now(), workflow };
    await writeJson(versionFile(workflow.projectId, workflow.id, version.id), version);
    const { workflow: _, ...summary } = version;
    return { ...summary, agentCount: workflow.agents.length };
  }

  const readVersion = async (pid, wid, vid) => (await readJson(versionFile(pid, wid, vid))) ?? Promise.reject(notFound('التصميم المحفوظ'));
  /** Every version with its design, the oldest first. The number of a version is its place here. */
  async function allVersions(pid, wid) {
    await getWorkflow(pid, wid);
    const versions = await readAll(await listIds(versionsDir(pid, wid)), (vid) => readJson(versionFile(pid, wid, vid)));
    return versions.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((v, i) => ({ ...v, number: i + 1, workflow: upgrade(v.workflow) }));
  }

  const repo = {
    projectDir,
    workflowDir,
    removeFile: (file) => rm(file),
    getProject,
    getWorkflow,

    async listProjects() {
      const projects = await readAll(await listIds(root), (id) => readJson(projectFile(id)));
      const withCounts = projects.map(async (p) => ({ ...p, workflowCount: (await listIds(workflowsDir(p.id))).length }));
      return (await Promise.all(withCounts)).sort(byNewest);
    },

    async createProject(fields) {
      const project = { id: randomUUID(), ...AI_DEFAULTS, ...fields, archived: false, createdAt: now(), updatedAt: now() };
      await writeJson(projectFile(project.id), project);
      return project;
    },

    updateProject(pid, fields) {
      return withLock(pid, async () => {
        const project = { ...(await getProject(pid)), ...fields, updatedAt: now() };
        await writeJson(projectFile(pid), project);
        return project;
      });
    },

    deleteProject(pid) {
      return withLock(pid, async () => {
        await getProject(pid);
        await rm(projectDir(pid), { recursive: true });
      });
    },

    /** Copies settings, workflows, files and connections; secrets are never part of a copy. */
    async duplicateProject(pid) {
      const { id, createdAt, updatedAt, archived, ...fields } = await getProject(pid);
      const workflows = await repo.listWorkflows(pid);
      const ids = new Map(workflows.map((w) => [w.id, randomUUID()]));
      const copy = await repo.createProject({ ...fields, name: `${fields.name.slice(0, 110)} (نسخة)` });
      for (const w of workflows) {
        // Workflows that use each other keep doing so inside the copy.
        const link = (c) => (c.type === 'workflow' ? { ...c, config: { ...c.config, workflowId: ids.get(c.config.workflowId) ?? '' } } : c);
        const copied = {
          ...w, id: ids.get(w.id), projectId: copy.id, agents: w.agents.map((a) => ({ ...a, components: a.components.map(link) })),
          ...(w.origin && { origin: { ...w.origin, wid: ids.get(w.origin.wid) ?? w.origin.wid } }),
        };
        await writeJson(workflowFile(copy.id, copied.id), copied);
      }
      for (const part of ['files', 'connections']) {
        await cp(path.join(projectDir(pid), part), path.join(projectDir(copy.id), part), { recursive: true })
          .catch((err) => { if (err.code !== 'ENOENT') throw err; });
      }
      return copy;
    },

    async listWorkflows(pid) {
      await getProject(pid);
      return (await readAll(await listIds(workflowsDir(pid)), async (wid) => upgrade(await readJson(workflowFile(pid, wid))))).sort(byNewest);
    },

    async createWorkflow(pid, { name, description }) {
      await getProject(pid);
      const workflow = {
        id: randomUUID(),
        projectId: pid,
        name,
        description,
        revision: 1,
        input: { text: '', fileIds: [], position: { x: 0, y: 0 } },
        report: { position: { x: -420, y: 0 } },
        agents: [],
        conditions: [],
        createdAt: now(),
        updatedAt: now(),
      };
      await writeJson(workflowFile(pid, workflow.id), workflow);
      return workflow;
    },

    /** Refuses content that must never reach the disk. */
    checkWorkflow(content) {
      const problem = structureProblem(content);
      if (problem) throw invalid(problem);
      return content;
    },
    /** Stores a complete workflow that was made elsewhere: imported, or built from a description. */
    async addWorkflow(pid, { name, description, input, report, agents, conditions }) {
      await getProject(pid);
      const workflow = { id: randomUUID(), projectId: pid, ...repo.checkWorkflow({ name, description, input, report, agents, conditions }), revision: 1, createdAt: now(), updatedAt: now() };
      await writeJson(workflowFile(pid, workflow.id), workflow);
      return workflow;
    },

    /** `revision` is the one the client edited; a mismatch means another tab saved first. */
    saveWorkflow(pid, wid, { revision, ...content }) {
      return withLock(wid, async () => {
        const current = await getWorkflow(pid, wid);
        if (revision !== current.revision) throw conflict('عُدّلت هذه الآلية في نافذة أخرى. أعد تحميل الصفحة لترى آخر نسخة.');
        const problem = structureProblem({ conditions: current.conditions, ...content });
        if (problem) throw invalid(problem);
        const next = { ...current, ...content, revision: current.revision + 1, updatedAt: now() };
        await writeJson(workflowFile(pid, wid), next);
        return next;
      });
    },

    async duplicateWorkflow(pid, wid) {
      const source = await getWorkflow(pid, wid);
      return repo.forkWorkflow(pid, wid, { name: `${source.name.slice(0, 110)} (نسخة)` });
    },
    /** A workflow of its own that starts from this one, or from one of its versions, and remembers where it came from. */
    async forkWorkflow(pid, wid, { name, vid }) {
      const current = await getWorkflow(pid, wid);
      const version = vid ? await readVersion(pid, wid, vid) : null;
      const { description, input, report, agents, conditions } = version ? upgrade(version.workflow) : current;
      const fork = {
        id: randomUUID(), projectId: pid, name, description, input, report, agents, conditions, revision: 1,
        origin: { wid, name: current.name, version: version?.name ?? null }, createdAt: now(), updatedAt: now(),
      };
      await writeJson(workflowFile(pid, fork.id), fork);
      // Everything done to it later is told from here.
      await saveVersion(fork, version ? `نقطة التفرّع من «${current.name.slice(0, 40)}»، ${version.name}`.slice(0, 120) : `نقطة التفرّع من «${current.name}»`.slice(0, 120), 'auto');
      return fork;
    },

    deleteWorkflow(pid, wid) {
      return withLock(wid, async () => {
        await getWorkflow(pid, wid);
        await rm(workflowDir(pid, wid), { recursive: true });
      });
    },

    /** Newest first. Each tells what changed since the one before it; the first has nothing to be compared with. */
    async listVersions(pid, wid, modelName) {
      const all = await allVersions(pid, wid);
      return all.map(({ workflow, ...v }, i) => ({ ...v, agentCount: workflow.agents.length, changes: i ? changesBetween(all[i - 1].workflow, workflow, modelName) : null })).reverse();
    },
    /** What the design has now that its newest version has not. */
    async unsavedChanges(pid, wid, modelName) {
      const last = (await allVersions(pid, wid)).at(-1);
      if (!last) return { since: null, changes: [] };
      return { since: { id: last.id, name: last.name, number: last.number }, changes: changesBetween(last.workflow, await getWorkflow(pid, wid), modelName) };
    },

    async createVersion(pid, wid, { name, note }) {
      return saveVersion(await getWorkflow(pid, wid), name, 'manual', note?.trim());
    },
    /** Keeps the design before a change made in one go, unless its newest version already holds it. */
    async keepVersion(pid, wid, name) {
      const workflow = await getWorkflow(pid, wid);
      const last = (await allVersions(pid, wid)).at(-1);
      return last && !changesBetween(last.workflow, workflow).length ? null : saveVersion(workflow, name.slice(0, 120), 'auto');
    },

    /** The state being replaced is kept as a version, so a restore can itself be undone. */
    restoreVersion(pid, wid, vid) {
      return withLock(wid, async () => {
        const current = await getWorkflow(pid, wid);
        const version = await readVersion(pid, wid, vid);
        await repo.keepVersion(pid, wid, `قبل الرجوع إلى «${version.name}»`);
        const { name, description, input, report, agents, conditions } = upgrade(version.workflow);
        const next = { ...current, name, description, input, report, agents, conditions, revision: current.revision + 1, updatedAt: now() };
        await writeJson(workflowFile(pid, wid), next);
        return next;
      });
    },
  };
  return repo;
}
