import Link from "next/link";

export default function FamilyNotFound() {
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-6 text-center">
      <h1 className="text-[24px] font-semibold">We couldn&apos;t open this page</h1>
      <p className="mt-2 text-[14px] text-muted">This family link is missing its access key or the key is wrong. Please use the exact link Anchorline sent you.</p>
      <Link href="/why" className="btn btn-primary mt-5">What is the Anchorline pilot?</Link>
    </div>
  );
}
