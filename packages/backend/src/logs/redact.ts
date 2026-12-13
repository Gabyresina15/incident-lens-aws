/**
 * Deterministic redaction of secrets and e-mail addresses before text reaches a model. No pattern
 * removes a line break, so line numbers in citations still match the original log. It only knows
 * the formats below: it lowers the risk of leaking a secret, it does not remove it.
 * Quantifiers are bounded so that a hostile 2 MB upload cannot stall the function.
 */
const MARK = "[REDACTED]";
const VALUE = `[^ \\t\\r\\n"',;&}]`;

const RULES: Array<[RegExp, string]> = [
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, MARK],
  [/\b(?:AIza[0-9A-Za-z_-]{20,512}|AQ\.[0-9A-Za-z_-]{20,512})/g, MARK],
  [/\bsk-[A-Za-z0-9_-]{16,512}/g, MARK],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,512}|xox[abprs]-[A-Za-z0-9-]{10,512})/g, MARK],
  [/\beyJ[A-Za-z0-9_-]{8,4096}\.[A-Za-z0-9_-]{8,4096}\.[A-Za-z0-9_-]{4,4096}/g, MARK],
  // "Bearer authentication failed" is prose: a token has a digit or punctuation in it.
  [/\b(Bearer[ \t]+)(?=[A-Za-z]{0,64}[0-9._~+/=-])[A-Za-z0-9._~+/=-]{8,4096}/gi, `$1${MARK}`],
  [/\b(Basic[ \t]+)[A-Za-z0-9+/]{16,4096}={0,2}/g, `$1${MARK}`],
  // Credentials in a URI: scheme://user:password@host
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^ \t\r\n/?#"']{1,256}@/gi, `$1${MARK}@`],
  [new RegExp(`((?:password|passwd|pwd)["']?[ \\t]{0,8}[=:][ \\t]{0,8}["']?)(?!\\[REDACTED\\])${VALUE}{1,512}`, "gi"), `$1${MARK}`],
  // Other names need a value that looks generated, so "token: expired" stays readable.
  [
    new RegExp(
      `((?:secret[_-]?access[_-]?key|session[_-]?token|access[_-]?token|auth[_-]?token|client[_-]?secret|api[_-]?key|secret|token)["']?[ \\t]{0,8}[=:][ \\t]{0,8}["']?)` +
        `(?!\\[REDACTED\\])(?=[A-Za-z]{0,64}[0-9!@#$%^*+=/_.-]|${VALUE}{16})${VALUE}{6,512}`,
      "gi",
    ),
    `$1${MARK}`,
  ],
  [/\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b/g, MARK],
];

const PRIVATE_KEY = /-----BEGIN [A-Z ]{0,32}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,32}PRIVATE KEY-----|$)/g;

export function redact(text: string): string {
  const withoutKeys = text.replace(PRIVATE_KEY, (block) => block.replace(/[^\r\n]+/g, MARK));
  return RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), withoutKeys);
}
