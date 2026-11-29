import { parse } from "marked";
import sanitizeHtml from "sanitize-html";

export function markdownToHTML(markdown: string) {
  const html = parse(markdown);
  // Allow only a super restricted set of tags and attributes
  const safeHtml = sanitizeHtml(html, {
    allowedTags: [
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "b",
      "i",
      "em",
      "strong",
      "a",
      "p",
      "table",
      "ul",
      "ol",
      "img",
      "pre",
      "blockquote",
      "tbody",
      "tr",
      "th",
      "td",
      "hr",
      "br",
      "code",
      "font"
    ],
    allowedAttributes: {
      a: ["href", "target", "rel"],
      img: ["height", "width", "src", "alt"]
    },
    // 只允许安全协议：挡掉 javascript:、data: 等（sanitize-html 默认已拦，
    // 这里显式声明，避免将来默认值变化导致回归）
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: {
      img: ["http", "https"]
    },
    // 外链一律补 rel="noopener noreferrer nofollow"：
    // 缺 noopener 时，被打开的第三方页面可以用 window.opener 把原标签页
    // 导航到钓鱼页（反向标签劫持）。target=_blank 的 markdown 链接很常见，
    // 而登录页与文本卡片都会渲染 markdown，所以必须强制补上。
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          ...attribs,
          rel: "noopener noreferrer nofollow"
        }
      })
    }
  });
  return safeHtml;
}
