import { httpRouter } from "convex/server";
import { FAKE_CHECKOUT_PATH } from "./paymob/fakeCallbacks";
import { showFakeCheckout, submitFakeCheckout } from "./paymob/fakeCheckout";

// HTTP routes on the Convex site (CONVEX_SITE_URL).
//
// - The fake Paymob checkout (YKPAY-8): answers 404 and does nothing unless
//   PAYMOB_MODE is `fake` (convex/paymob/fakeCheckout.ts).
// - Paymob's callback routes, PAYMOB_TRANSACTION_CALLBACK_PATH and
//   PAYMOB_SUBSCRIPTION_CALLBACK_PATH, come with YKPAY-10; the fake already
//   posts its signed callbacks there (convex/paymob/fakeDelivery.ts).

const http = httpRouter();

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
