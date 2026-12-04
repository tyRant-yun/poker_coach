export type ReferenceEnvironment =
  | "RIVERLINE_REFERENCE_DIRECTORY"
  | "RIVERLINE_H05_DIRECTORY";
/** Missing optional originals remain visible skips; an explicitly required gate fails closed. */
export function referenceSkip(
  name: ReferenceEnvironment,
  env: NodeJS.ProcessEnv = process.env,
): false | string {
  if (env[name]) return false;
  const reason = `missing ${name}: original verified assets were not supplied`;
  if (env.RIVERLINE_REQUIRE_REFERENCES === "1")
    throw Error(`Required reference gate cannot run: ${reason}`);
  return reason;
}
