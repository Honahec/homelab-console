import { useMemo } from "react";
import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Separator } from "@/components/ui/separator";
import { Table } from "@/components/ui/table";
import { releaseNotes } from "./i18n/release-notes";

export default function ReleaseNotes({
  notes,
  language,
  project,
  tag,
}: {
  notes: string;
  language: string;
  project: string;
  tag: string;
}) {
  // Skipped releases can reuse footnote names in the same dialog.
  const components = useMemo<Components>(
    () => ({
      a({ node: _node, href, "aria-describedby": description, ...props }) {
        if (!href) return props.children;
        const local = href.startsWith("#");
        return (
          <a
            {...props}
            href={href}
            aria-describedby={description && tag + "-" + description}
            target={local ? undefined : "_blank"}
            rel={local ? undefined : "noreferrer"}
          />
        );
      },
      h2: ({ node: _node, id, ...props }) => <h2 {...props} id={id && tag + "-" + id} />,
      hr: () => <Separator />,
      table: ({ children }) => <Table>{children}</Table>,
    }),
    [tag],
  );

  return (
    <div className="release-notes">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        remarkRehypeOptions={{ clobberPrefix: tag + "-" }}
        components={components}
        urlTransform={(url, key, { properties }) => {
          if ("dataFootnoteRef" in properties || "dataFootnoteBackref" in properties) return url;
          if (!url) return undefined;
          const file = `${project}/${key === "src" ? "raw" : "blob"}/${tag}/CHANGELOG.md`;
          try {
            return defaultUrlTransform(new URL(url, file).href) || undefined;
          } catch {
            return undefined;
          }
        }}
      >
        {releaseNotes(notes, language)}
      </Markdown>
    </div>
  );
}
