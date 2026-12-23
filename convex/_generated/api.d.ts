/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ai_improveText from "../ai/improveText.js";
import type * as boardMembers_mutations from "../boardMembers/mutations.js";
import type * as boardMembers_queries from "../boardMembers/queries.js";
import type * as carouselImages_mutations from "../carouselImages/mutations.js";
import type * as carouselImages_queries from "../carouselImages/queries.js";
import type * as crons from "../crons.js";
import type * as donations_applyTransaction from "../donations/applyTransaction.js";
import type * as donations_manage from "../donations/manage.js";
import type * as donations_manageLinks from "../donations/manageLinks.js";
import type * as donations_monthly from "../donations/monthly.js";
import type * as donations_refundLedger from "../donations/refundLedger.js";
import type * as donations_settings from "../donations/settings.js";
import type * as donations_start from "../donations/start.js";
import type * as donations_status from "../donations/status.js";
import type * as donations_stop from "../donations/stop.js";
import type * as donations_validators from "../donations/validators.js";
import type * as email_content from "../email/content.js";
import type * as email_outbox from "../email/outbox.js";
import type * as email_preview from "../email/preview.js";
import type * as email_send from "../email/send.js";
import type * as email_settings from "../email/settings.js";
import type * as email_templates from "../email/templates.js";
import type * as emailSubscribers_mutations from "../emailSubscribers/mutations.js";
import type * as emailSubscribers_queries from "../emailSubscribers/queries.js";
import type * as facebookPosts_mutations from "../facebookPosts/mutations.js";
import type * as facebookPosts_queries from "../facebookPosts/queries.js";
import type * as facebookPosts_sync from "../facebookPosts/sync.js";
import type * as faqs_mutations from "../faqs/mutations.js";
import type * as faqs_queries from "../faqs/queries.js";
import type * as finance_adminRows from "../finance/adminRows.js";
import type * as finance_alerts from "../finance/alerts.js";
import type * as finance_donations from "../finance/donations.js";
import type * as finance_exports from "../finance/exports.js";
import type * as finance_monthlyGifts from "../finance/monthlyGifts.js";
import type * as finance_paymobReport from "../finance/paymobReport.js";
import type * as finance_queries from "../finance/queries.js";
import type * as finance_refunds from "../finance/refunds.js";
import type * as finance_roles from "../finance/roles.js";
import type * as http from "../http.js";
import type * as lib_adminExport from "../lib/adminExport.js";
import type * as lib_attemptLimits from "../lib/attemptLimits.js";
import type * as lib_donationRules from "../lib/donationRules.js";
import type * as lib_donationStart from "../lib/donationStart.js";
import type * as lib_emailRules from "../lib/emailRules.js";
import type * as lib_finance from "../lib/finance.js";
import type * as lib_manageLink from "../lib/manageLink.js";
import type * as lib_money from "../lib/money.js";
import type * as lib_monthlyGiftRules from "../lib/monthlyGiftRules.js";
import type * as lib_paymobReport from "../lib/paymobReport.js";
import type * as lib_reconcile from "../lib/reconcile.js";
import type * as lib_reference from "../lib/reference.js";
import type * as lib_refundRules from "../lib/refundRules.js";
import type * as lib_secrets from "../lib/secrets.js";
import type * as paymob_authToken from "../paymob/authToken.js";
import type * as paymob_callbackSecret from "../paymob/callbackSecret.js";
import type * as paymob_client from "../paymob/client.js";
import type * as paymob_config from "../paymob/config.js";
import type * as paymob_errors from "../paymob/errors.js";
import type * as paymob_fake from "../paymob/fake.js";
import type * as paymob_fakeCallbacks from "../paymob/fakeCallbacks.js";
import type * as paymob_fakeCheckout from "../paymob/fakeCheckout.js";
import type * as paymob_fakeDelivery from "../paymob/fakeDelivery.js";
import type * as paymob_fakeState from "../paymob/fakeState.js";
import type * as paymob_fakeValidators from "../paymob/fakeValidators.js";
import type * as paymob_plans from "../paymob/plans.js";
import type * as paymob_process from "../paymob/process.js";
import type * as paymob_real from "../paymob/real.js";
import type * as paymob_reconcile from "../paymob/reconcile.js";
import type * as paymob_signature from "../paymob/signature.js";
import type * as paymob_simulate from "../paymob/simulate.js";
import type * as paymob_subscriptionCheck from "../paymob/subscriptionCheck.js";
import type * as paymob_webhook from "../paymob/webhook.js";
import type * as resources_mutations from "../resources/mutations.js";
import type * as resources_queries from "../resources/queries.js";
import type * as stories_mutations from "../stories/mutations.js";
import type * as stories_queries from "../stories/queries.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "ai/improveText": typeof ai_improveText;
  "boardMembers/mutations": typeof boardMembers_mutations;
  "boardMembers/queries": typeof boardMembers_queries;
  "carouselImages/mutations": typeof carouselImages_mutations;
  "carouselImages/queries": typeof carouselImages_queries;
  crons: typeof crons;
  "donations/applyTransaction": typeof donations_applyTransaction;
  "donations/manage": typeof donations_manage;
  "donations/manageLinks": typeof donations_manageLinks;
  "donations/monthly": typeof donations_monthly;
  "donations/refundLedger": typeof donations_refundLedger;
  "donations/settings": typeof donations_settings;
  "donations/start": typeof donations_start;
  "donations/status": typeof donations_status;
  "donations/stop": typeof donations_stop;
  "donations/validators": typeof donations_validators;
  "email/content": typeof email_content;
  "email/outbox": typeof email_outbox;
  "email/preview": typeof email_preview;
  "email/send": typeof email_send;
  "email/settings": typeof email_settings;
  "email/templates": typeof email_templates;
  "emailSubscribers/mutations": typeof emailSubscribers_mutations;
  "emailSubscribers/queries": typeof emailSubscribers_queries;
  "facebookPosts/mutations": typeof facebookPosts_mutations;
  "facebookPosts/queries": typeof facebookPosts_queries;
  "facebookPosts/sync": typeof facebookPosts_sync;
  "faqs/mutations": typeof faqs_mutations;
  "faqs/queries": typeof faqs_queries;
  "finance/adminRows": typeof finance_adminRows;
  "finance/alerts": typeof finance_alerts;
  "finance/donations": typeof finance_donations;
  "finance/exports": typeof finance_exports;
  "finance/monthlyGifts": typeof finance_monthlyGifts;
  "finance/paymobReport": typeof finance_paymobReport;
  "finance/queries": typeof finance_queries;
  "finance/refunds": typeof finance_refunds;
  "finance/roles": typeof finance_roles;
  http: typeof http;
  "lib/adminExport": typeof lib_adminExport;
  "lib/attemptLimits": typeof lib_attemptLimits;
  "lib/donationRules": typeof lib_donationRules;
  "lib/donationStart": typeof lib_donationStart;
  "lib/emailRules": typeof lib_emailRules;
  "lib/finance": typeof lib_finance;
  "lib/manageLink": typeof lib_manageLink;
  "lib/money": typeof lib_money;
  "lib/monthlyGiftRules": typeof lib_monthlyGiftRules;
  "lib/paymobReport": typeof lib_paymobReport;
  "lib/reconcile": typeof lib_reconcile;
  "lib/reference": typeof lib_reference;
  "lib/refundRules": typeof lib_refundRules;
  "lib/secrets": typeof lib_secrets;
  "paymob/authToken": typeof paymob_authToken;
  "paymob/callbackSecret": typeof paymob_callbackSecret;
  "paymob/client": typeof paymob_client;
  "paymob/config": typeof paymob_config;
  "paymob/errors": typeof paymob_errors;
  "paymob/fake": typeof paymob_fake;
  "paymob/fakeCallbacks": typeof paymob_fakeCallbacks;
  "paymob/fakeCheckout": typeof paymob_fakeCheckout;
  "paymob/fakeDelivery": typeof paymob_fakeDelivery;
  "paymob/fakeState": typeof paymob_fakeState;
  "paymob/fakeValidators": typeof paymob_fakeValidators;
  "paymob/plans": typeof paymob_plans;
  "paymob/process": typeof paymob_process;
  "paymob/real": typeof paymob_real;
  "paymob/reconcile": typeof paymob_reconcile;
  "paymob/signature": typeof paymob_signature;
  "paymob/simulate": typeof paymob_simulate;
  "paymob/subscriptionCheck": typeof paymob_subscriptionCheck;
  "paymob/webhook": typeof paymob_webhook;
  "resources/mutations": typeof resources_mutations;
  "resources/queries": typeof resources_queries;
  "stories/mutations": typeof stories_mutations;
  "stories/queries": typeof stories_queries;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
