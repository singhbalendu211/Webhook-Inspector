import { httpServer, io, getUserRoom } from "./app.js";
import { ensureSignatureSchema } from "./db.js";
import { startEndpointCleanupJob } from "./services/cleanupService.js";

const PORT = process.env.PORT || 5000;

httpServer.listen(PORT, async () => {
  console.log(`Server is running at http://localhost:${PORT}`);
  try {
    await ensureSignatureSchema();
  } catch (err) {
    console.error("Failed to ensure signature schema:", err.message);
  }
  startEndpointCleanupJob(15 * 1000, (deletedRows) => {
    deletedRows.forEach(({id, user_id}) => io.to(getUserRoom(user_id)).emit("endpoint:deleted", { id }));
  });
});