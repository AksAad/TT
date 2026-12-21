/**
 * Markdown renderer for assistant chat messages.
 *
 * Backed by `react-markdown` + `remark-gfm` (tables, task lists, strikethrough,
 * autolinks) + `rehype-highlight` (syntax highlighting via highlight.js).
 *
 * The component map keeps the existing `.chat-md` styling intact and forces
 * every `<a>` to open in a new tab with `rel="noopener noreferrer"` so the
 * assistant cannot navigate the user away from the app.
 */
import { useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import "highlight.js/styles/github.css";

interface Props {
  /** Raw assistant content, including streaming partials. */
  text: string;
  /** Optional className applied to the wrapper. */
  className?: string;
}

const components: Components = {
  a({ href, children, ...rest }) {
    return (
      <a href={href} target={href?.startsWith("/") && !href.startsWith("//") ? "_self" : "_blank"} rel="noopener noreferrer" {...rest}>
        {children as ReactNode}
      </a>
    );
  },
  // Chat lives inside a page that already has h1; flatten h1→h2 to keep the
  // visual hierarchy consistent with the existing `.chat-md` styles.
  h1({ children, ...rest }) {
    return <h2 {...rest}>{children as ReactNode}</h2>;
  },
};

export function Markdown({ text, className }: Props) {
  const wrapperClass = useMemo(
    () => `chat-md${className ? ` ${className}` : ""}`,
    [className],
  );

  if (!text) return null;

  return (
    <div className={wrapperClass}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
