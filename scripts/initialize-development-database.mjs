process.env.APP_ENV = "development";
process.env.SQLITE_DB_PATH ||= "./data/nexore-dev.sqlite";
process.env.ASHLAND_SKIP_ENV_FILE = "true";

await Promise.all([
  import("../dist/data/ticketRanking.js"),
  import("../dist/data/suggestionStore.js"),
  import("../dist/data/serviceAssignmentStore.js"),
  import("../dist/data/denunciaEvidenceStore.js"),
]);

console.log("[CONFIG] banco de development preparado pelas migrações existentes.");
