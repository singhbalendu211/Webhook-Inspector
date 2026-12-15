/*
 * ============================================================================
 * ENTRYPOINT: src/server.js
 * ============================================================================
 * WHY THIS FILE IS SEPARATE FROM app.js:
 * - app.js creates the Express routes + Socket.IO server, WITHOUT listening on a port.
 * - server.js actually starts listening on PORT (e.g. 5000) and starts timers.
 * - That split lets Supertest tests import `app` directly in memory without crashing
 *   with "EADDRINUSE: port 5000 already in use" or leaving background timers running!
 */
import { httpServer, io, getUserRoom } from "./app.js";
import { startEndpointCleanupJob } from "./services/cleanupService.js";

const PORT = process.env.PORT || 5000;

httpServer.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);

  // Every 15 seconds, delete expired temporary endpoints from PostgreSQL.
  // For each deleted endpoint, notify ONLY its owner's private Socket.IO room (`user:<id>`)
  // so Column 1 in the React UI removes expired endpoints live without refreshing.
  startEndpointCleanupJob(15 * 1000, (deletedRows) => {
    deletedRows.forEach(({ id, user_id }) =>
      io.to(getUserRoom(user_id)).emit("endpoint:deleted", { id })
    );
  });
});
