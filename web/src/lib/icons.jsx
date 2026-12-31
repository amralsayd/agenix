import { RTL } from './i18n.js';
import '@fortawesome/fontawesome-svg-core/styles.css';
import { config } from '@fortawesome/fontawesome-svg-core';
import {
  faArrowDownWideShort, faArrowLeft, faArrowRight, faCalculator, faFilter, faLayerGroup, faObjectGroup, faRightLeft, faTable, faBan, faBolt, faBoxArchive, faBoxOpen, faBrain, faBullhorn, faCalendarDays, faChartColumn, faChartLine, faChevronDown, faCircleCheck, faCircleXmark,
  faClipboardCheck, faClock, faClockRotateLeft, faCodeBranch, faCodeFork, faCloud, faCloudArrowDown, faCode, faCoins, faCopy, faDatabase, faDiagramProject, faDownload, faEnvelope, faEye, faFile, faFileArrowUp,
  faFileCsv, faFileExcel, faFileImage, faFileLines, faFilePdf, faFlask, faFloppyDisk, faFolderOpen, faForwardStep, faFutbol, faGear, faGlobe, faGraduationCap, faHand, faHashtag, faHeadset, faArrowPointer, faGaugeHigh, faComments, faHeartPulse, faHighlighter,
  faInbox, faKey, faLanguage, faLightbulb, faLink, faListCheck, faMagnifyingGlass, faPaperPlane, faPenNib, faPenToSquare, faPlay, faPlug, faPlus, faRightToBracket, faRobot,
  faRotateLeft, faRotateRight, faScaleBalanced, faServer, faShieldHalved, faSitemap, faSpinner, faStop, faTerminal, faTrashCan, faTriangleExclamation, faTruck, faUserLock, faUsers,
  faUserTie, faWandMagicSparkles, faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { faFacebookMessenger, faTelegram, faWhatsapp } from '@fortawesome/free-brands-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';

config.autoAddCss = false; // the stylesheet is bundled above

/** Icons an agent can wear, with the label shown in the picker. */
export const AGENT_ICONS = {
  bot: [faRobot, 'روبوت'], lightbulb: [faLightbulb, 'فكرة'], brain: [faBrain, 'تفكير'], search: [faMagnifyingGlass, 'بحث'],
  'chart-column': [faChartColumn, 'رسم بياني'], 'chart-line': [faChartLine, 'اتجاه'], database: [faDatabase, 'بيانات'], coins: [faCoins, 'مال'],
  'file-text': [faFileLines, 'مستند'], 'folder-open': [faFolderOpen, 'ملفات'], 'pen-nib': [faPenNib, 'كتابة'], language: [faLanguage, 'ترجمة'],
  'clipboard-check': [faClipboardCheck, 'مراجعة'], 'list-check': [faListCheck, 'مهام'], 'scale-balanced': [faScaleBalanced, 'قانون'], 'shield-halved': [faShieldHalved, 'حماية'],
  globe: [faGlobe, 'ويب'], 'cloud-arrow-down': [faCloudArrowDown, 'جلب'], 'paper-plane': [faPaperPlane, 'إرسال'], envelope: [faEnvelope, 'بريد'],
  bullhorn: [faBullhorn, 'إعلان'], headset: [faHeadset, 'دعم'], users: [faUsers, 'فريق'], 'user-tie': [faUserTie, 'إدارة'],
  'graduation-cap': [faGraduationCap, 'تعليم'], futbol: [faFutbol, 'رياضة'], 'heart-pulse': [faHeartPulse, 'صحة'], truck: [faTruck, 'توصيل'],
  'calendar-days': [faCalendarDays, 'مواعيد'], code: [faCode, 'برمجة'],
};

const ICONS = {
  sitemap: faSitemap, branch: faCodeBranch, fork: faCodeFork, save: faFloppyDisk, 'edit-text': faPenToSquare, 'arrow-down-wide-short': faArrowDownWideShort, calculator: faCalculator, filter: faFilter, 'layer-group': faLayerGroup, 'object-group': faObjectGroup, 'right-left': faRightLeft, table: faTable,
  clock: faClock, download: faDownload, flask: faFlask, 'forward-step': faForwardStep, stop: faStop,
  'arrow-right': RTL ? faArrowRight : faArrowLeft, ban: faBan, bolt: faBolt, 'box-archive': faBoxArchive, 'box-open': faBoxOpen, 'chevron-down': faChevronDown, 'circle-check': faCircleCheck,
  'circle-xmark': faCircleXmark, 'clock-rotate-left': faClockRotateLeft, cloud: faCloud, 'cloud-arrow-down': faCloudArrowDown, copy: faCopy, workflow: faDiagramProject, eye: faEye,
  file: faFile, 'file-arrow-up': faFileArrowUp, 'file-csv': faFileCsv, 'file-excel': faFileExcel, 'file-image': faFileImage, 'file-lines': faFileLines, 'file-pdf': faFilePdf,
  hashtag: faHashtag, highlighter: faHighlighter, gear: faGear, hand: faHand, inbox: faInbox, key: faKey, link: faLink, play: faPlay, plug: faPlug, plus: faPlus, 'right-to-bracket': faRightToBracket,
  'rotate-left': faRotateLeft, 'rotate-right': faRotateRight, server: faServer, spinner: faSpinner, terminal: faTerminal, 'trash-can': faTrashCan,
  telegram: faTelegram, whatsapp: faWhatsapp, messenger: faFacebookMessenger, coins: faCoins, pointer: faArrowPointer, gauge: faGaugeHigh, comments: faComments, database: faDatabase,
  'triangle-exclamation': faTriangleExclamation, 'user-lock': faUserLock, wand: faWandMagicSparkles, xmark: faXmark,
};

export function Icon({ name, spin }) {
  return <FontAwesomeIcon icon={ICONS[name] ?? AGENT_ICONS[name]?.[0] ?? faRobot} spin={spin} fixedWidth aria-hidden />;
}
