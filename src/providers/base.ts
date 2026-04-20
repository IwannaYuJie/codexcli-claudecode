import type { ProviderInput, ProviderOutput } from "../types.ts";

export interface ChatProvider {
  sendTurn(input: ProviderInput): Promise<ProviderOutput>;
}
