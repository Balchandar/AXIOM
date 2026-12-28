import { useEffect, useMemo, useState } from "react";

export interface Customer {
  id: number;
  name: string;
  email: string;
  city: string;
}

type Status = "loading" | "ready" | "failed";

export function CustomerPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/customers", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Status ${response.status}`);
        return response.json() as Promise<Customer[]>;
      })
      .then((loaded) => {
        setCustomers(loaded);
        setStatus("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("failed");
      });
    return () => controller.abort();
  }, []);

  const sorted = useMemo(
    () => [...customers].sort((a, b) => a.name.localeCompare(b.name)),
    [customers],
  );

  const toggleSelection = (id: number) =>
    setSelected((current) => (current === id ? null : id));

  return (
    <main>
      <h1>Customers</h1>
      {status === "loading" && <p role="status">Loading customers…</p>}
      {status === "failed" && <p role="alert">Customers could not be loaded.</p>}
      {status === "ready" && (
        <CustomerTable customers={sorted} selected={selected} onToggle={toggleSelection} />
      )}
    </main>
  );
}

interface CustomerTableProps {
  customers: Customer[];
  selected: number | null;
  onToggle: (id: number) => void;
}

function CustomerTable({ customers, selected, onToggle }: CustomerTableProps) {
  return (
    <table>
      <caption>Customers</caption>
      <thead>
        <tr>
          <th>Name</th>
          <th>Email</th>
          <th>City</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        {customers.map((customer) => (
          <tr key={customer.id} className={selected === customer.id ? "selected" : undefined}>
            <td>{customer.name}</td>
            <td>{customer.email}</td>
            <td>{customer.city}</td>
            <td>
              <button onClick={() => onToggle(customer.id)}>
                {selected === customer.id ? "Deselect" : "Select"}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
