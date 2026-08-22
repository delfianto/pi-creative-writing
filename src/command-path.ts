export function commandPath(value: string): string {
  let pathname = value.trim();
  if (pathname.startsWith("@")) pathname = pathname.slice(1).trim();
  if (
    pathname.length >= 2 &&
    ((pathname.startsWith('"') && pathname.endsWith('"')) ||
      (pathname.startsWith("'") && pathname.endsWith("'")))
  )
    pathname = pathname.slice(1, -1);
  return pathname;
}
