(() => {
  const nonce = `${Math.round(performance.timeOrigin)}-${Math.random().toString(36).slice(2, 10)}`;
  const top = window === window.top ? 1 : 0;
  console.log(`WITNESS-DOC ${nonce} ${top} ${location.href}`);
  const counts = Object.create(null);
  globalThis.w = (name) => {
    counts[name] = (counts[name] ?? 0) + 1;
    console.log(
      `WITNESS ${nonce} ${name} ${counts[name]} ${performance.timeOrigin + performance.now()}`
    );
  };
})();
