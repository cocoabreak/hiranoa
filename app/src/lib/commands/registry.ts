export interface Command {
  id: string;
  label?: () => string | null;
  /** パレットでの選択可否。ショートカットからの実行可否は run 側で判定する。 */
  enabled?: () => boolean;
  run: () => void | Promise<void>;
}

export interface PaletteCommand {
  id: string;
  label: string;
  disabled?: boolean;
}

const commands = new Map<string, Command>();

export function registerCommand(command: Command): void {
  commands.set(command.id, command);
}

export function runCommand(id: string): void {
  void commands.get(id)?.run();
}

/** 動的な翻訳ラベルを持つ、ユーザー向けコマンドだけを返す。 */
export function listPaletteCommands(): PaletteCommand[] {
  return [...commands.values()].flatMap((command) => {
    const label = command.label?.();
    if (!label) return [];
    const item: PaletteCommand = { id: command.id, label };
    if (command.enabled?.() === false) item.disabled = true;
    return [item];
  });
}
