const enabled = () =>
  process.env.NO_COLOR == null &&
  process.env.KEPT_COLOR !== "0" &&
  process.stdout.isTTY;

const wrap = (code, text) => (enabled() ? `\u001b[${code}m${text}\u001b[0m` : text);

export const color = {
  bold: (text) => wrap("1", text),
  dim: (text) => wrap("2", text),
  red: (text) => wrap("31", text),
  green: (text) => wrap("32", text),
  yellow: (text) => wrap("33", text),
  cyan: (text) => wrap("36", text),
  magenta: (text) => wrap("35", text),
  white: (text) => wrap("37", text),
};

export function setColorEnabled(value) {
  if (value === false) process.env.KEPT_COLOR = "0";
  if (value === true) delete process.env.KEPT_COLOR;
}
