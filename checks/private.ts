const address = /[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g;
const publicDomain = /(^|\.)(example\.(com|org|net)|test|invalid|noreply\.github\.com|openshell\.internal)$/;
const traces = [
  /claude\.ai\/code\/session/i,
  /[a-z]:\\+Users\\+\w/i,
  /\/home\/(?!node\b|sandbox\b|user\b)\w+/,
];

export function findPrivate(text: string, terms: string[]): { line: number; what: string }[] {
  return text.split("\n").flatMap((content, index) => {
    const found: string[] = [];
    for (const match of content.matchAll(address)) {
      if (!publicDomain.test(match[1] ?? "") && !/^\d/.test(match[1] ?? ""))
        found.push("a real email address");
    }
    if (traces.some((trace) => trace.test(content))) found.push("a session link or a personal path");
    const lower = content.toLowerCase();
    if (terms.some((term) => lower.includes(term.toLowerCase()))) found.push("a private term");
    return found.map((what) => ({ line: index + 1, what }));
  });
}
