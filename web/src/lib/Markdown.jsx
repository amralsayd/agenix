import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

// Text from a model: HTML is not rendered, and pictures are not loaded, since fetching one could leak data in its address.
const components = {
  h1: 'h2',
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
  img: ({ alt }) => <span>{alt}</span>,
  table: ({ children }) => <div className="table-wrap"><table>{children}</table></div>,
};
export const Markdown = ({ children }) => <div className="output tall markdown" dir="auto" tabIndex={0}><ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{children}</ReactMarkdown></div>;
