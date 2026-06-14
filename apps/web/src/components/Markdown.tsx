/**
 * Markdown renderer for assistant chat messages.
 *
 * Backed by `react-markdown` + `remark-gfm` (tables, task lists, strikethrough,
 * autolinks) + `rehype-highlight` (syntax highlighting via highlight.js).
 *
 * The highlight.js theme follows the user's resolved theme (light → github,
 * dark → github-dark). We swap stylesheets by toggling a single `<link>` tag
 * mounted into `<head>` so theme switches are instant and we don't ship both
 * stylesheets at once (avoiding the override-order problem).
 *
 * The component map keeps the existing `.chat-md` styling intact and forces
 * every `<a>` to open in a new tab with `rel="noopener noreferrer"` so the
 * assistant cannot navigate the user away from the app.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { usePreferences } from "../auth/PreferencesContext";

// Resolve the URL for each highlight.js theme at build time. Vite turns these
// into asset URLs the browser can fetch on demand.
import hljsDarkUrl from "highlight.js/styles/github-dark.css?url";
import hljsLightUrl from "highlight.js/styles/github.css?url";

interface Props {
  /** Raw assistant content, including streaming partials. */
  text: string;
  /** Optional className applied to the wrapper. */
  className?: string;
}

const HLJS_LINK_ID = "verakis-hljs-theme";

function ensureHljsLink(href: string) {
  if (typeof document === "undefined") return;
  let link = document.getElementById(HLJS_LINK_ID) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement("link");
    link.id = HLJS_LINK_ID;
    link.rel = "stylesheet";
    document.head.appendChild(link);
  }
  if (link.href !== href) link.href = href;
}

const components: Components = {
  a({ href, children, ...rest }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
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
  const { theme } = usePreferences();

  useEffect(() => {
    ensureHljsLink(theme === "dark" ? hljsDarkUrl : hljsLightUrl);
  }, [theme]);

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
