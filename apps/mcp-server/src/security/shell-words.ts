/**
 * Split a shell command into simple commands, each a list of words with quotes removed.
 * Good enough for policy checks, not a shell parser: no expansion, and redirect targets are dropped.
 */
export function simpleCommands(command: string): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word: string | undefined;
  let redirect = false;
  let quote: string | undefined;

  const endWord = () => {
    if (word !== undefined && !redirect) words.push(word);
    if (word !== undefined) redirect = false;
    word = undefined;
  };
  const endCommand = () => {
    endWord();
    redirect = false;
    if (words.length) out.push(words);
    words = [];
  };

  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      if (c === quote) quote = undefined;
      else if (c === "\\" && quote === '"' && i + 1 < command.length) word += command[++i]!;
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (c === "\\" && i + 1 < command.length) {
      const next = command[++i]!;
      if (next !== "\n") word = (word ?? "") + next;
    } else if (c === " " || c === "\t") endWord();
    else if (c === "<" || c === ">") {
      // A leading file descriptor ("2>") belongs to the redirect.
      if (word !== undefined && /^\d+$/.test(word)) word = undefined;
      endWord();
      redirect = true;
    } else if (";|&\n()`".includes(c)) endCommand();
    else word = (word ?? "") + c;
  }
  endCommand();
  return out;
}
