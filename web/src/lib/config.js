import { createContext, useContext } from 'react';

export const ConfigContext = createContext(null);
export const useConfig = () => useContext(ConfigContext);
/** The open project, for everything that follows its AI choices. */
export const ProjectContext = createContext(null);
export const useProject = () => useContext(ProjectContext);

export const formatCost = (usd) => (usd > 0 && usd < 0.0001 ? 'أقل من 0.0001$' : `${Number(usd.toFixed(usd < 0.01 ? 4 : 3))}$`);
export { EFFORT_NAMES as EFFORT_LABELS } from '@domain/ai.js';
