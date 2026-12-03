// Idempotent: creates only what is missing for the current NETWORK.
import { closeAll, setup } from "@cleanhour/hedera";

try {
  await setup();
  console.log("setup complete");
} finally {
  closeAll();
}
