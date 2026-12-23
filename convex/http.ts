import { httpRouter } from "convex/server";
import {
  PAYMOB_SUBSCRIPTION_CALLBACK_PATH,
  PAYMOB_TRANSACTION_CALLBACK_PATH,
} from "./paymob/config";
import { FAKE_CHECKOUT_PATH } from "./paymob/fakeCallbacks";
import { showFakeCheckout, submitFakeCheckout } from "./paymob/fakeCheckout";
import { subscriptionCallback, transactionCallback } from "./paymob/webhook";

// HTTP routes on the Convex site (CONVEX_SITE_URL).
//
// - Paymob's callbacks (YKPAY-10, convex/paymob/webhook.ts): 64 KB at most,
//   403 with nothing written on a bad HMAC, else 200; only the IDs are
//   stored and the truth is read back from Paymob (convex/paymob/process.ts).
//   The fake posts its signed callbacks here too (fakeDelivery.ts).
// - The fake Paymob checkout (YKPAY-8): answers 404 and does nothing unless
//   PAYMOB_MODE is `fake` (convex/paymob/fakeCheckout.ts).

const http = httpRouter();

http.route({
  path: PAYMOB_TRANSACTION_CALLBACK_PATH,
  method: "POST",
  handler: transactionCallback,
});
http.route({
  path: PAYMOB_SUBSCRIPTION_CALLBACK_PATH,
  method: "POST",
  handler: subscriptionCallback,
});

http.route({
  path: FAKE_CHECKOUT_PATH,
  method: "GET",
  handler: showFakeCheckout,
});
http.route({
  path: FAKE_CHECKOUT_PATH,
  method: "POST",
  handler: submitFakeCheckout,
});

export default http;
