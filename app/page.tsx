import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 p-8">
      <h1 className="text-4xl font-bold">Twiggy Genie</h1>
      <p className="text-lg text-gray-600">
        Food ordering through a chat assistant and an MCP server, with diet,
        allergen and confirmation rules enforced on the server.
      </p>
      <div className="flex gap-4">
        <Link href="/signup" className="rounded bg-black px-4 py-2 text-white">Sign up</Link>
        <Link href="/login" className="rounded border px-4 py-2">Log in</Link>
      </div>
    </main>
  );
}
