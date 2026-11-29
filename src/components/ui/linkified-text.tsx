import React from "react";

const URL_REGEX = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/g;

function splitTrailingPunctuation(rawUrl: string): { url: string; trailing: string } {
  let url = rawUrl;
  let trailing = "";
  while (url.length > 0 && /[.,;:!?)]$/.test(url)) {
    const last = url[url.length - 1];
    if (last === ")") {
      const openCount = (url.match(/\(/g) || []).length;
      const closeCount = (url.match(/\)/g) || []).length;
      if (closeCount <= openCount) break;
    }
    trailing = last + trailing;
    url = url.slice(0, -1);
  }
  return { url, trailing };
}

export function LinkifiedText({ text }: { text: string }) {
  if (!text) return null;
  const parts = text.split(URL_REGEX);

  return (
    <>
      {parts.map((part, idx) => {
        if (idx % 2 === 1 && /^https?:\/\//i.test(part)) {
          const { url, trailing } = splitTrailingPunctuation(part);
          return (
            <React.Fragment key={idx}>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline underline-offset-2 hover:text-primary/80 break-all"
              >
                {url}
              </a>
              {trailing}
            </React.Fragment>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
}

