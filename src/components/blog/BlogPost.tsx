import ReactMarkdown from "react-markdown";
import { cx } from "../../utils/cx";
import ScrollRegion from "../common/ScrollRegion";
import CodeBlock from "./CodeBlock";
import Mermaid from "./Mermaid";
import Steps from "./Steps";
import Play from "./interactive/Play";
import Quiz from "./interactive/Quiz";
import Sim from "./interactive/Sim";
import {
  remarkCallouts,
  rehypeBlocks,
  type CalloutKind,
} from "./markdown/plugins";
import remarkGfm from "remark-gfm";
import rehypePrismPlus from "rehype-prism-plus";
import CodePenEmbed from "./CodePenEmbed";
import WaveBody from "../backgrounds/WaveBody";
import type { Components } from "react-markdown";
import { Children, isValidElement, useMemo } from "react";
import type { ReactNode, ReactElement } from "react";
import "../../styles/blog.css";
import "../../styles/blog-interactive.css";
import { useTranslation, type Messages } from "../../i18n/LanguageContext";
import { formatDate } from "../../i18n/formatDate";
import { Link } from "react-router";
import { useLocalePath } from "../../i18n/useLocalePath";

interface BlogPostProps {
  title: string;
  date: string;
  featuredImage?: string;
  content: string;
  /** Shown when the reader's language has no translation of this post. */
  notice?: string;
}

const CODEPEN = /^https?:\/\/(www\.)?codepen\.io\/.+\/pen\/.+$/;

/**
 * The CodePen URL when it is all a paragraph contains, so it can be embedded.
 *
 * remark-gfm autolinks a bare URL, so what arrives is one `<a>`. react-markdown
 * passes a lone child as itself and several as an array; `Children.toArray`
 * covers both. Checking only for an array left every embed as a plain link.
 */
function isCodePenUrl(children: ReactNode): string | null {
  const nodes = Children.toArray(children);
  if (nodes.length !== 1) return null;
  const [child] = nodes;
  const url =
    typeof child === "string"
      ? child.trim()
      : isValidElement<{ href?: string }>(child)
        ? child.props.href
        : undefined;
  return url && CODEPEN.test(url) ? url : null;
}

/** Plain text of rendered children, for heading anchors. */
function textOf(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) return children.map(textOf).join("");
  if (children && typeof children === "object" && "props" in children) {
    return textOf(
      (children as ReactElement<{ children?: ReactNode }>).props.children
    );
  }
  return "";
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

type Props = Record<string, unknown> | undefined;
const prop = (props: Props, key: string) =>
  typeof props?.[key] === "string" ? (props[key] as string) : undefined;

const makeComponents = (
  localePath: (p: string) => string,
  m: Messages
): Components => ({
  // Override <p> to detect CodePen URLs
  p({ children }) {
    const codepenUrl = isCodePenUrl(children);
    if (codepenUrl) {
      return <CodePenEmbed url={codepenUrl} />;
    }
    return <p className="paragraph-blog">{children}</p>;
  },
  h1({ children }) {
    return <h2 className="subtitle-blog">{children}</h2>;
  },
  h2({ children }) {
    const id = slugify(textOf(children));
    return (
      <h2 id={id} className="subtitle-blog">
        <a href={`#${id}`} className="anchor-blog" aria-label={m.blog.anchor}>
          #
        </a>
        {children}
      </h2>
    );
  },
  h3({ children }) {
    const id = slugify(textOf(children));
    return (
      <h3 id={id} className="emphasis-title-blog">
        <a href={`#${id}`} className="anchor-blog" aria-label={m.blog.anchor}>
          #
        </a>
        {children}
      </h3>
    );
  },
  h4({ children }) {
    return <h4 className="minor-title-blog">{children}</h4>;
  },
  a({ href, children }) {
    // Internal cross-links between articles stay in the tab and keep the
    // reader's language. Every link used to get `target="_blank"`, so a link to
    // another article on this site opened a second tab at an unprefixed path,
    // which is neither where the reader was nor in the language they were
    // reading.
    if (href?.startsWith("/")) {
      return (
        <Link to={localePath(href)} className="link-blog">
          {children}
        </Link>
      );
    }
    if (href?.startsWith("#")) {
      return (
        <a href={href} className="link-blog">
          {children}
        </a>
      );
    }
    return (
      <a
        href={href}
        className="link-blog"
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
    );
  },
  ul({ children, className }) {
    return <ul className={cx("list-blog-unordered", className)}>{children}</ul>;
  },
  ol({ children, start }) {
    return (
      <ol className="list-blog-ordered" start={start}>
        {children}
      </ol>
    );
  },
  li({ children, className }) {
    return <li className={cx("list-item", className)}>{children}</li>;
  },
  img({ src, alt, title }) {
    // `![alt](src "Caption")` — the title becomes a visible caption.
    return (
      <span className="figure-blog">
        <img
          src={typeof src === "string" ? src : undefined}
          alt={alt ?? ""}
          className="image-container-blog"
          loading="lazy"
        />
        {title && <span className="figure-blog-caption">{title}</span>}
      </span>
    );
  },
  strong({ children }) {
    return <strong className="strong-blog">{children}</strong>;
  },
  blockquote({ node, children }) {
    const kind = prop(node?.properties, "dataCallout") as
      CalloutKind | undefined;
    if (kind) {
      return (
        <aside className="callout-blog" data-callout={kind}>
          <p className="callout-blog-label">{m.blog.callout[kind]}</p>
          {children}
        </aside>
      );
    }
    return <blockquote className="quote-blog">{children}</blockquote>;
  },
  table({ children }) {
    return (
      <ScrollRegion className="table-blog" label={m.a11y.table}>
        <table>{children}</table>
      </ScrollRegion>
    );
  },
  // The empty corner of a comparison table labels nothing, so it is no header.
  th({ children, style }) {
    return children ? (
      <th style={style}>{children}</th>
    ) : (
      <td className="table-blog-corner" />
    );
  },
  hr() {
    return <hr className="rule-blog" />;
  },
  pre({ node, children, className }) {
    const props = node?.properties;
    const block = prop(props, "dataBlock");
    const source = prop(props, "dataSource") ?? "";
    const meta = prop(props, "dataMeta");
    const title = prop(props, "dataTitle");
    if (block === "mermaid") return <Mermaid source={source} caption={title} />;
    if (block === "steps") return <Steps source={source} meta={meta} />;
    if (block === "play") return <Play source={source} caption={title} />;
    if (block === "quiz") return <Quiz source={source} title={title} />;
    if (block === "sim") {
      const name = meta?.trim().split(/\s/)[0] ?? "";
      return <Sim name={name} source={source} title={title} />;
    }
    return (
      <CodeBlock
        language={prop(props, "dataLanguage")}
        title={title}
        className={className}
      >
        {children}
      </CodeBlock>
    );
  },
});

export default function BlogPost({
  title,
  date,
  featuredImage,
  content,
  notice,
}: BlogPostProps) {
  const { locale, m } = useTranslation();
  const localePath = useLocalePath();
  const components = useMemo(
    () => makeComponents(localePath, m),
    [localePath, m]
  );

  return (
    <div className="overflow-hidden">
      <WaveBody />
      <div className="relative mx-auto max-w-[800px] px-[30px] pt-page pb-[30px] [--page-gap:84px] max-md:px-5 max-md:[--page-gap:24px]">
        {/* A post is usually arrived at from a card somewhere else on the
            site, and the only way back was the browser's own button — which an
            installed PWA does not show. `blog.backToPosts` was already in both
            dictionaries, just never rendered. */}
        <Link
          to={localePath("/posts")}
          className="motion-glass mb-6 inline-flex items-center gap-2 rounded-full border border-black/10 bg-white/30 px-4 py-2 text-[14px] font-semibold !text-black no-underline hover:bg-white/45 dark:border-white/15 dark:bg-white/10 dark:!text-white dark:hover:bg-white/20"
        >
          <span aria-hidden="true">&larr;</span>
          {m.blog.backToPosts}
        </Link>
        <h1 className="title-blog">{title}</h1>
        <p className="paragraph-blog mb-4 text-black dark:text-white/85">
          {formatDate(date, locale)}
        </p>
        {notice && (
          <p
            role="note"
            className="mb-6 rounded-lg border border-black/10 bg-white/40 px-4 py-3 text-[15px] text-black/85 dark:border-white/15 dark:bg-white/10 dark:text-white/85"
          >
            {notice}
          </p>
        )}
        {featuredImage && (
          <img
            src={featuredImage}
            alt=""
            className="image-container-blog"
            loading="lazy"
          />
        )}
        <article className="prose-blog">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkCallouts]}
            rehypePlugins={[
              rehypeBlocks,
              [rehypePrismPlus, { ignoreMissing: true }],
            ]}
            components={components}
          >
            {content}
          </ReactMarkdown>
        </article>
      </div>
    </div>
  );
}
