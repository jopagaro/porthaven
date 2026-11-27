/**
 * The module registry. Order matters: within any hook or pipeline step, modules
 * run in this order.
 *
 * - onLand: property (deeds, rent, buy/auction) runs before events (cards, taxes),
 *   contracts (court square) and bourse (the Bourse square).
 * - Quarter steps: each step is normally handled by one module (see README), so
 *   order only matters when two modules handle the same step.
 */
import type { EngineModule } from "./module";
import type { ModuleName } from "./types";
import { macroModule } from "../modules/macro";
import { propertyModule } from "../modules/property";
import { bankingModule } from "../modules/banking";
import { bourseModule } from "../modules/bourse";
import { contractsModule } from "../modules/contracts";
import { politicsModule } from "../modules/politics";
import { eventsModule } from "../modules/events";

export type ModuleList = readonly EngineModule<ModuleName>[];

export const MODULES: ModuleList = [
  macroModule,
  propertyModule,
  bankingModule,
  bourseModule,
  contractsModule,
  politicsModule,
  eventsModule,
];
