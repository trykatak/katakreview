for (const [key, value] of Object.entries(process.env)) {
  if (!key.startsWith("PULLFROG_") || value === undefined) continue;
  const renamed = `KATAK_${key.slice("PULLFROG_".length)}`;
  if (process.env[renamed] === undefined) process.env[renamed] = value;
}
for (const [key, value] of Object.entries(process.env)) {
  if (!key.startsWith("KATAK_") || value === undefined) continue;
  const legacy = `PULLFROG_${key.slice("KATAK_".length)}`;
  if (process.env[legacy] === undefined) process.env[legacy] = value;
}
