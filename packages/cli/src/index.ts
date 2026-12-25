import { run } from './commands.js';

// `mortmain audit G... | head` closes the pipe early. The command still runs to its
// end, so that a payment is never cut in half and the exit code keeps its meaning.
process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EPIPE') throw e;
});

process.exitCode = await run(process.argv.slice(2), {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  env: process.env,
});
