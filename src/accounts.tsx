import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { usePlaidLink } from "react-plaid-link";
import {
  Landmark,
  Plus,
  RefreshCw,
  ArrowUpRight,
  ShieldCheck,
  Unplug,
  EyeOff,
  Pencil,
  CreditCard,
  Wallet,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { send, useAction } from "./api";
import {
  useApp,
  PageTitle,
  Card,
  Badge,
  Modal,
  EmptyState,
} from "./components";
import type { Account } from "../shared/types";
import { toast } from "./toast";
/** "connected" -> "Connected". */
const humanizeStatus = (status: string) =>
  status.charAt(0).toUpperCase() + status.slice(1).replaceAll("_", " ");
export function ConnectButton({
  itemId,
  label = "Connect with Plaid",
}: {
  itemId?: string;
  label?: string;
}) {
  const [token, setToken] = useState<string | null>(null);
  const action = useAction(
    () => send<{ link_token: string }>("/plaid/link", itemId ? { itemId } : {}),
    "",
  );
  return (
    <>
      <button
        className="button"
        disabled={action.isPending}
        onClick={() =>
          action.mutate(undefined, { onSuccess: (r) => setToken(r.link_token) })
        }
      >
        <Landmark size={17} />
        {action.isPending ? "Preparing secure connection…" : label}
      </button>
      {token && (
        <PlaidSession
          token={token}
          itemId={itemId}
          onClose={() => setToken(null)}
        />
      )}
    </>
  );
}
function PlaidSession({
  token,
  itemId,
  onClose,
}: {
  token: string;
  itemId?: string;
  onClose: () => void;
}) {
  const exchange = useAction(
    (data: { publicToken: string; institution: string }) =>
      itemId ? send(`/plaid/${itemId}/sync`) : send("/plaid/exchange", data),
    "Account connected",
  );
  const { open, ready } = usePlaidLink({
    token,
    onSuccess: (publicToken, metadata) =>
      exchange.mutate(
        {
          publicToken: publicToken ?? "",
          institution: metadata.institution?.name ?? "Connected institution",
        },
        { onSettled: onClose },
      ),
    onExit: (error) => {
      if (error)
        toast.error(error.display_message ?? "Connection was not completed");
      onClose();
    },
  });
  useEffect(() => {
    if (ready) open();
  }, [ready, open]);
  return null;
}
export default function Accounts() {
  const { bootstrap } = useApp(),
    [adding, setAdding] = useState(false),
    [editing, setEditing] = useState<Account | null>(null),
    [disconnect, setDisconnect] = useState<string | null>(null),
    [keepHistory, setKeepHistory] = useState(true);
  const { register, handleSubmit, reset } = useForm<{
    name: string;
    institution: string;
    type: string;
    mask: string;
  }>();
  const create = useAction(
    (data: { name: string; institution: string; type: string; mask: string }) =>
      send("/accounts", { ...data, mask: data.mask || undefined }),
    "Account added",
  );
  const update = useAction(
    (data: { id: string; name?: string; excluded?: boolean }) =>
      send(
        "/accounts/" + data.id,
        { name: data.name, excluded: data.excluded },
        "PATCH",
      ),
  );
  const sync = useAction(
    (id: string) => send("/plaid/" + id + "/sync"),
    "Transactions refreshed",
  );
  const remove = useAction(
    () => send("/plaid/" + disconnect + "/disconnect", { keepHistory }),
    "Account disconnected",
  );
  return (
    <>
      <PageTitle
        eyebrow="CONNECTED TO YOUR EVERYDAY"
        title="All your accounts. One picture."
        description="Bring your cards, bank accounts, and cash into the same trustworthy ledger."
        action={<ConnectButton />}
      />
      <div className="notice">
        <ShieldCheck size={20} />
        <span>
          SpendLens never receives your bank login credentials. You authenticate
          securely through Plaid Link.
        </span>
        <Badge>
          {bootstrap.plaidEnvironment === "sandbox"
            ? "Sandbox environment"
            : "Live connections"}
        </Badge>
      </div>
      {!bootstrap.plaidConfigured && (
        <div className="notice amber">
          <Landmark size={19} />
          <span>
            Plaid credentials haven’t been configured on the server. Add a
            manual account and import statements while you finish setup.
          </span>
        </div>
      )}
      <div className="accounts-grid">
        {bootstrap.accounts.map((a) => {
          const item = bootstrap.items.find((i) => i.id === a.plaidItemId),
            // A bank account with no connection behind it, e.g. one restored from a backup.
            unlinked = a.source === "plaid" && !item,
            needsReconnect =
              unlinked ||
              item?.status === "error" ||
              item?.status === "reconnect";
          return (
            <Card className="account-card" key={a.id}>
              <div className="account-top">
                <span className="institution-mark">
                  {a.type === "cash" ? (
                    <Wallet size={23} />
                  ) : (
                    <Landmark size={23} />
                  )}
                </span>
                <Badge
                  tone={
                    needsReconnect
                      ? "amber"
                      : item?.status === "connected"
                        ? "green"
                        : "neutral"
                  }
                >
                  {needsReconnect
                    ? "Needs reconnecting"
                    : item
                      ? humanizeStatus(item.status)
                      : "Manual account"}
                </Badge>
              </div>
              <span className="eyebrow">{a.institution}</span>
              <h2>{a.name}</h2>
              <p className="account-mask">
                {a.mask ? "•••• " + a.mask : a.type} <CreditCard size={19} />
              </p>
              <div className="account-sync">
                {item?.lastSuccess
                  ? "Last synced " + new Date(item.lastSuccess).toLocaleString()
                  : unlinked
                    ? "History kept. Connect this bank again to resume syncing."
                    : "Ready for manual entries and imports"}
              </div>
              {a.excluded && <Badge>Hidden from spending</Badge>}
              {item?.syncError && (
                <p className="inline-error">
                  {item.syncError.replaceAll("_", " ")}
                </p>
              )}
              <div className="account-actions">
                <Link
                  to={"/transactions?account=" + a.id}
                  className="text-link"
                >
                  View transactions <ArrowUpRight size={15} />
                </Link>
                <div>
                  {item && item.status !== "disconnected" && (
                    <button
                      className="icon-button"
                      title="Sync account"
                      disabled={sync.isPending}
                      onClick={() => sync.mutate(item.id)}
                    >
                      <RefreshCw size={17} />
                    </button>
                  )}
                  <button
                    className="icon-button"
                    title="Rename account"
                    onClick={() => setEditing(a)}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    className="icon-button"
                    title={
                      a.excluded ? "Include in spending" : "Hide from spending"
                    }
                    onClick={() =>
                      update.mutate({ id: a.id, excluded: !a.excluded })
                    }
                  >
                    <EyeOff size={17} />
                  </button>
                  {item && item.status !== "disconnected" && (
                    <button
                      className="icon-button"
                      title="Disconnect institution"
                      onClick={() => setDisconnect(item.id)}
                    >
                      <Unplug size={17} />
                    </button>
                  )}
                </div>
              </div>
              {item && ["reconnect", "error"].includes(item.status) && (
                <ConnectButton itemId={item.id} label="Reconnect account" />
              )}
            </Card>
          );
        })}
        <button className="add-account-card" onClick={() => setAdding(true)}>
          <span>
            <Plus size={27} />
          </span>
          <h3>Add a manual account</h3>
          <p>
            Cash, an unsupported bank,
            <br />
            or a card you import yourself.
          </p>
        </button>
      </div>
      {!bootstrap.accounts.length && (
        <EmptyState title="Start with the accounts you use most">
          Connect your bank above, or add a manual account to get started today.
        </EmptyState>
      )}
      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Add a manual account"
        description="Give this part of your financial life a home."
      >
        <form
          className="modal-body"
          onSubmit={handleSubmit((data) =>
            create.mutate(data, {
              onSuccess: () => {
                setAdding(false);
                reset();
              },
            }),
          )}
        >
          <label>
            Account name
            <input required placeholder="Everyday cash" {...register("name")} />
          </label>
          <label>
            Institution
            <input
              placeholder="Cash or your bank name"
              {...register("institution")}
            />
          </label>
          <div className="form-grid">
            <label>
              Type
              <select {...register("type")}>
                <option value="cash">Cash</option>
                <option value="credit">Credit card</option>
                <option value="checking">Checking</option>
                <option value="savings">Savings</option>
              </select>
            </label>
            <label>
              Last four digits <span className="optional">optional</span>
              <input maxLength={4} pattern="[0-9]{4}" {...register("mask")} />
            </label>
          </div>
          <button className="button full" disabled={create.isPending}>
            Add account
          </button>
        </form>
      </Modal>
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title="Rename account"
      >
        <form
          className="modal-body"
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get("name"));
            if (editing)
              update.mutate(
                { id: editing.id, name },
                { onSuccess: () => setEditing(null) },
              );
          }}
        >
          <label>
            Account name
            <input name="name" required defaultValue={editing?.name} />
          </label>
          <button className="button">Save name</button>
        </form>
      </Modal>
      <Modal
        open={!!disconnect}
        onClose={() => setDisconnect(null)}
        title="Disconnect this institution?"
        description="All accounts at this connection will stop syncing."
      >
        <div className="modal-body">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={keepHistory}
              onChange={(e) => setKeepHistory(e.target.checked)}
            />
            Keep historical transactions
          </label>
          <p>
            {keepHistory
              ? "Your historical ledger will remain available."
              : "Plaid-only history will be deleted. Transactions supported by imported statements will remain."}
          </p>
          <div className="form-actions">
            <button
              className="button secondary"
              onClick={() => setDisconnect(null)}
            >
              Cancel
            </button>
            <button
              className="button danger"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => setDisconnect(null),
                })
              }
            >
              Disconnect
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
