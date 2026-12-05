import type { Metadata } from "next";
import { getNet } from "@/lib/data";
import { PageTitle } from "@/components/ui";
import { PlantForm } from "@/components/plant-form";

export const metadata: Metadata = { title: "Add a plant" };

export default async function NewPlantPage() {
  const net = await getNet();
  return (
    <>
      <PageTitle title="Add your plant" sub="Its seller agent reads the meter every hour, gets each clean hour certified, and sells the certificates to buyer agents." />
      <PlantForm net={net} shareAccount={process.env.DEYE_SHARE_ACCOUNT?.trim() || null} />
    </>
  );
}
