import Navbar from "@/components/Navbar";
import OrderPaymentStatusClient from "@/components/orders/OrderPaymentStatusClient";

export default async function OrderPaymentStatusPage(
  props: PageProps<"/orders/[code]/status">,
) {
  const { code } = await props.params;
  let decodedCode = code || "";
  try {
    decodedCode = decodeURIComponent(code || "");
  } catch {
    decodedCode = code || "";
  }

  return (
    <div className="min-h-screen bg-[#fafafa]">
      <Navbar />
      <OrderPaymentStatusClient initialCode={decodedCode} />
    </div>
  );
}
