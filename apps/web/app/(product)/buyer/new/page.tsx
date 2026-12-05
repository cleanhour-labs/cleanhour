import type { Metadata } from "next";
import { getNet } from "@/lib/data";
import { PageTitle } from "@/components/ui";
import { JoinForm } from "@/components/join-form";

export const metadata: Metadata = { title: "Make a buyer agent" };

export default async function NewBuyerPage() {
  const net = await getNet();
  return (
    <>
      <PageTitle title="Make a buyer agent" sub="Give it a budget and rules; it buys certificates for your hours and asks you before a large buy." />
      <JoinForm net={net} />
    </>
  );
}
