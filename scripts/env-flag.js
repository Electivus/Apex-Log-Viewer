// The one reading of an on/off environment variable for the scripts, the test runners and the E2E harness.
// '1' and 'true' turn it on, in any case and with surrounding spaces; anything else, or unset, is off.
const ON = new Set(['1', 'true']);

function envFlag(name, env = process.env) {
  return ON.has(
    String(env[name] ?? '')
      .trim()
      .toLowerCase()
  );
}

module.exports = { envFlag };
