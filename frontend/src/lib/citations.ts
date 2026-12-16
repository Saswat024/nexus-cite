/** Keep stored source indices in sync with the citation links shown in Markdown. */
export function parseCitations(content: string) {
  const indices = new Set<number>();
  const markdown = content.replace(
    /[[【［]\s*(\d+(?:\s*,\s*\d+)*)(?:†[^\]】］]*)?\s*[\]】］](?!\()/g,
    (_, group: string) =>
      group
        .split(",")
        .map((part) => {
          const index = Number(part);
          indices.add(index);
          return "[" + index + "](#citation-" + index + ")";
        })
        .join(""),
  );
  return { markdown, indices };
}
