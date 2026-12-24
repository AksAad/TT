/**
 * @verakis/connectors
 *
 * Purpose: built-in connector plugins. Connectors are pure adapters that
 * translate external system data into core's Partial<Account> and Signal
 * shapes — they contain NO business logic and default to read-only access.
 * Dependencies: @verakis/core contracts only; global fetch (Node 20+).
 * Extension points: extend BaseConnector to add a new integration without
 * modifying any existing connector or core domain.
 */

import type { ConnectorPlugin } from "@verakis/core";
import { CsvConnector } from "./csv";
import { HubSpotConnector } from "./hubspot";
import { MixpanelConnector } from "./mixpanel";
import { SalesforceConnector } from "./salesforce";
import { ZendeskConnector } from "./zendesk";

export { BaseConnector } from "./base-connector";
export type { BaseConnectorOptions } from "./base-connector";
export { SalesforceConnector } from "./salesforce";
export { HubSpotConnector } from "./hubspot";
export { MixpanelConnector } from "./mixpanel";
export { ZendeskConnector } from "./zendesk";
export { CsvConnector, parseCsv, csvFields } from "./csv";

/** Fresh instances of all five built-in connectors. */
export function createBuiltinConnectors(): ConnectorPlugin[] {
  return [
    new SalesforceConnector(),
    new HubSpotConnector(),
    new MixpanelConnector(),
    new ZendeskConnector(),
    new CsvConnector(),
  ];
}
