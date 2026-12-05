import { UserError } from '../utils/text.js';

/** Recursive-descent arithmetic parser. No eval. */
export function calculate(expression) {
  const source = expression.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');
  if (!source || source.length > 200) throw new UserError('Give an expression, e.g. .calculate (2+3)*4');
  const tokens = source.match(/\d+(?:\.\d+)?|\.\d+|[-+*/%^()]/g) || [];
  if (tokens.join('') !== source) throw new UserError('Only numbers and + - * / % ^ ( ) are allowed.');
  let i = 0;
  let depth = 0;
  const bad = () => new UserError('That expression is not valid.');

  const sum = () => {
    let value = product();
    while (tokens[i] === '+' || tokens[i] === '-') value = tokens[i++] === '+' ? value + product() : value - product();
    return value;
  };
  const product = () => {
    let value = unary();
    while (['*', '/', '%'].includes(tokens[i])) {
      const op = tokens[i++];
      const right = unary();
      value = op === '*' ? value * right : op === '/' ? value / right : value % right;
    }
    return value;
  };
  const unary = () => {
    if (++depth > 100) throw bad();
    let value;
    if (tokens[i] === '-') { i += 1; value = -unary(); } else if (tokens[i] === '+') { i += 1; value = unary(); } else value = power();
    depth -= 1;
    return value;
  };
  const power = () => {
    const base = atom();
    if (tokens[i] !== '^') return base;
    i += 1;
    return base ** unary();
  };
  const atom = () => {
    const token = tokens[i++];
    if (token === '(') {
      const value = sum();
      if (tokens[i++] !== ')') throw bad();
      return value;
    }
    const value = Number(token);
    if (token === undefined || Number.isNaN(value)) throw bad();
    return value;
  };

  const result = sum();
  if (i !== tokens.length) throw bad();
  if (!Number.isFinite(result)) throw new UserError('Result is undefined or too large.');
  return Number(result.toPrecision(12));
}
