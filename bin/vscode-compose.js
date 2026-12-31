#!/usr/bin/env node
import { runCli } from '../src/cli.js';

const code = runCli(process.argv.slice(2));
if (process.argv[2] !== 'watch') {
  process.exit(code);
}
