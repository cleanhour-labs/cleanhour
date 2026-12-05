import { Shell } from "@/components/shell";
import { PrivyRoot } from "@/components/privy-root";
import { privyAppId } from "@/lib/auth";

export default function ProductLayout({ children }: { children: React.ReactNode }) {
  return (
    <PrivyRoot appId={privyAppId()}>
      <Shell>{children}</Shell>
    </PrivyRoot>
  );
}
