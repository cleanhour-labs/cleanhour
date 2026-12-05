import type { Metadata } from "next";
import { getNet } from "@/lib/data";
import { PageTitle, Panel, TextLink } from "@/components/ui";
import { JoinForm } from "@/components/join-form";

export const metadata: Metadata = { title: "Make a buyer agent" };

export default async function NewBuyerPage() {
  const net = await getNet();
  return (
    <>
      <PageTitle title="Make a buyer agent" sub="Give it a budget and rules; it buys certificates for your hours and asks you before a large buy." />
      {net === "testnet" ? (
        <JoinForm />
      ) : (
        <Panel>
          <p className="text-[14px] text-ink-2">Sign-up runs on testnet (test money). Switch to Testnet at the top to make an agent.</p>
          <div className="mt-3">
            <TextLink href="/buyer">Back to buyer agents</TextLink>
          </div>
        </Panel>
      )}
    </>
  );
}
