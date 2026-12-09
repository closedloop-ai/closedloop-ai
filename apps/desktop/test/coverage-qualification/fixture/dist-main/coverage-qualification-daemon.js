function daemonWork() {
  return 13;
}

daemonWork();
process.stdout.write(
  `${JSON.stringify({ nodeOptions: process.env.NODE_OPTIONS ?? null })}\n`
);
