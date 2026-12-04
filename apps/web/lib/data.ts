// The one data seam. Pages call getData() and never know where the numbers came from.
// Today it serves sample data; the testnet reader plugs in here once the topic ids are set.
import { cache } from "react";
import { buildSample } from "./sample.ts";
import type { DataSet } from "./types.ts";

export const getData = cache(async (): Promise<DataSet> => buildSample());
