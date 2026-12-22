import { useState } from "react";
import Layout from "@/components/Layout";
import ServicesList from "@/components/ServicesList";
import { getSignedInUser } from "@/utils/session";

/** Other services inside the account (menu + home page card), for every signed-in user. */
export default function AgentServices() {
  const [user] = useState(getSignedInUser);
  const name = user?.firstName || user?.first_name;
  const isAgent = user?.role === "agent" || user?.role === "sub-agent";
  const intro = name
    ? `Hello, I am ${name}${isAgent ? ", an agent" : ""}.`
    : "Hello,";

  return (
    <Layout user={user}>
      <div className="min-h-screen bg-neutral-50">
        <div className="container mx-auto max-w-3xl px-4 py-8 sm:py-10">
          <h1 className="text-2xl font-extrabold text-neutral-900 sm:text-3xl">Other services</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Extra services from the office. Tap a service to chat with the admin
            on WhatsApp.
          </p>
          <ServicesList intro={intro} />
        </div>
      </div>
    </Layout>
  );
}
