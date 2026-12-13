import path from 'node:path';

// MS-SHLLINK §2.1.1: HasName, HasWorkingDir, HasArguments, IsUnicode, HasExpString, PreferEnvironmentPath.
const linkFlags = 0x020002b4;
const targetCapacity = 260;

function quoteWindowsArgument(arg: string): string {
  return '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&') + '"';
}

function stringData(value: string): Buffer {
  const data = Buffer.alloc(2 + 2 * value.length);
  data.writeUInt16LE(value.length);
  data.write(value, 2, 'utf16le');
  return data;
}

export function windowsShortcut(node: string, args: readonly string[]): Buffer {
  const command = args.map(quoteWindowsArgument).join(' ');
  const commandLine = `"${node}" ${command}`;
  if (
    !path.isAbsolute(node) ||
    node.length >= targetCapacity ||
    commandLine.length >= 32_767 ||
    /[\0\r\n]|%[^%]+%/.test(commandLine)
  ) {
    throw new Error('The Windows shortcut cannot represent the service command.');
  }

  const header = Buffer.alloc(0x4c);
  header.writeUInt32LE(header.length);
  Buffer.from('0114020000000000c000000000000046', 'hex').copy(header, 4);
  header.writeUInt32LE(linkFlags, 20);
  header.writeUInt32LE(7, 60);

  // MS-SHLLINK §2.5.4: the Unicode target follows the 260-byte ANSI field.
  const target = Buffer.alloc(0x314);
  target.writeUInt32LE(target.length);
  target.writeUInt32LE(0xa0000001, 4);
  if (/^[ -~]+$/.test(node)) target.write(node, 8, 'ascii');
  target.write(node, 8 + targetCapacity, 'utf16le');

  return Buffer.concat([
    header,
    stringData('Electivus Custom Logs capture'),
    stringData(path.dirname(node)),
    stringData(command),
    target,
    Buffer.alloc(4)
  ]);
}
