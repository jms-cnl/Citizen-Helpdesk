import { useEffect, useRef, useState } from "react";
import axios from "axios";

interface Complaint {
  source: string;
  sender: string;
  message: string;
  time: string;
}

interface GatewayStatus {
  id: string;
  status: string;
  lastHeartbeat: string | null;
  queueCount: number;
  smsReceived: number;
  successfulUploads: number;
  failedUploads: number;
  lastSmsReceived: string;
}

interface GatewaySetting {
  use_global_settings: boolean;
  max_messages_per_hour: number | null;
  max_messages_per_day: number | null;
}

interface ManagedGateway {
  id: number;
  display_name: string;
  gateway_code: string;
  device_model: string | null;
  app_version: string | null;
  role: string;
  approval_state: string;
  operational_state: string;
  is_enabled: boolean;
  is_paused: boolean;
  backup_active: boolean;
  provider: string | null;
  sim_type: string;
  sim_number_masked: string | null;
  last_heartbeat_at: string | null;
  battery_level: number | null;
  is_charging: boolean | null;
  internet_available: boolean | null;
  metadata: {
    networkType?: string;
    simProvider?: string;
    androidVersion?: string;
    appVersion?: string;
    uptimeSeconds?: number;
    signalStrength?: string;
  } | null;
  local_queue_count: number;
  sent_this_hour: number;
  sent_today: number;
  failed_this_hour: number;
  last_error: string | null;
  configuration_version: number;
  settings: GatewaySetting | null;
}

interface GlobalSettings {
  max_messages_per_hour: number;
  max_messages_per_day: number;
  min_send_interval_seconds: number;
  heartbeat_timeout_seconds: number;
}

interface GatewayManagementResponse {
  success: boolean;
  setupRequired: boolean;
  reason?: string;
  gateways: ManagedGateway[];
  globalSettings: GlobalSettings | null;
}

interface SmsBlacklistEntry {
  id: string;
  phone_number: string;
  reason: string | null;
  is_active: boolean;
}

function App() {

  const [activePage, setActivePage] = useState<
    "dashboard" | "gateways" | "activity" | "blacklist" | "settings"
  >("dashboard");
  
  const lastComplaintsJsonRef = useRef("");
  const lastGatewayJsonRef = useRef("");
  const lastManagementJsonRef = useRef("");

  const [complaints, setComplaints] = useState<Complaint[]>([]);

  const [gateway, setGateway] = useState<GatewayStatus>({
    id: "",
    status: "offline",
    lastHeartbeat: null,
    queueCount: 0,
    smsReceived: 0,
    successfulUploads: 0,
    failedUploads: 0,
    lastSmsReceived: "",
  });

  const [management, setManagement] =
    useState<GatewayManagementResponse>({
      success: true,
      setupRequired: false,
      gateways: [],
      globalSettings: null,
    });

  const [managementLoading, setManagementLoading] =
    useState(true);

  const [blacklist, setBlacklist] = useState<SmsBlacklistEntry[]>([]);
  const [blacklistNumber, setBlacklistNumber] = useState("");
  const [blacklistReason, setBlacklistReason] = useState("");

  const [now, setNow] = useState(Date.now());

  const preserveScrollAfterPollingUpdate = () => {
    const scrollY = window.scrollY;

    requestAnimationFrame(() => {
      if (Math.abs(window.scrollY - scrollY) > 80) {
        window.scrollTo({
          top: scrollY,
          left: window.scrollX,
        });
      }
    });
  };

  const loadComplaints = async () => {
    try {
      const response = await axios.get(
        "http://localhost:3001/complaints"
      );
      const nextComplaints = [
        ...response.data,
      ].reverse();
      const nextJson = JSON.stringify(nextComplaints);

      if (
        nextJson !==
        lastComplaintsJsonRef.current
      ) {
        lastComplaintsJsonRef.current = nextJson;
        setComplaints(nextComplaints);
        preserveScrollAfterPollingUpdate();
      }

    } catch (error) {
      console.error(error);
    }
  };

  const loadGatewayStatus = async () => {
    try {
      const response = await axios.get(
        "http://localhost:3001/gateway-status"
      );
      const nextJson = JSON.stringify(response.data);

      if (nextJson !== lastGatewayJsonRef.current) {
        lastGatewayJsonRef.current = nextJson;
        setGateway(response.data);
        preserveScrollAfterPollingUpdate();
      }

    } catch (error) {
      console.error(error);
    }
  };

  const loadGatewayManagement = async () => {
    try {
      const response = await axios.get<GatewayManagementResponse>(
        "http://localhost:3001/sms-gateways"
      );
      const nextJson = JSON.stringify(response.data);

      if (
        nextJson !==
        lastManagementJsonRef.current
      ) {
        lastManagementJsonRef.current = nextJson;
        setManagement(response.data);
        preserveScrollAfterPollingUpdate();
      }
    } catch (error) {
      console.error(error);

      setManagement({
        success: false,
        setupRequired: false,
        reason: "Unable to load SMS Gateway Management.",
        gateways: [],
        globalSettings: null,
      });
    } finally {
      setManagementLoading(false);
    }
  };

  const loadBlacklist = async () => {
    try {
      const response = await axios.get(
        "http://localhost:3001/sms-blacklist"
      );

      setBlacklist(response.data);
    } catch (error) {
      console.error(error);
    }
  };

  const addBlacklist = async () => {
    if (!blacklistNumber.trim()) return;

    try {
      await axios.post(
        "http://localhost:3001/sms-blacklist",
        {
          phone_number: blacklistNumber,
          reason: blacklistReason,
        }
      );

      alert("Blacklist entry saved successfully.");

      setBlacklistNumber("");
      setBlacklistReason("");

      loadBlacklist();
    } catch (error) {
      console.error(error);
      alert("Failed to save blacklist entry.");
    }
  };

  const toggleBlacklist = async (
    id: string,
    isActive: boolean
  ) => {
    try {
      await axios.patch(
        `http://localhost:3001/sms-blacklist/${id}`,
        {
          is_active: !isActive,
        }
      );

      loadBlacklist();
    } catch (error) {
      console.error(error);
    }
  };

  const deleteBlacklist = async (id: string) => {
    try {
      await axios.delete(
        `http://localhost:3001/sms-blacklist/${id}`
      );
      alert("Blacklist entry deleted successfully.");

      loadBlacklist();
    } catch (error) {
      console.error(error);
      alert("Failed to delete blacklist entry.");
    }
  };

  const approveGateway = async (id: number) => {
    try {
      await axios.post(
        `http://localhost:3001/sms-gateways/${id}/approve`
      );

      loadGatewayManagement();
    } catch (error) {
      console.error(error);
    }
  };
  const rejectGateway = async (id: number) => {
    try {
      await axios.post(
        `http://localhost:3001/sms-gateways/${id}/reject`
      );

      loadGatewayManagement();
    } catch (error) {
      console.error(error);
    }
  };

  const enableGateway = async (id: number) => {
    try {
      await axios.post(
        `http://localhost:3001/sms-gateways/${id}/enable`
      );

      loadGatewayManagement();
    } catch (error) {
      console.error(error);
    }
  };

  const disableGateway = async (id: number) => {
    try {
      await axios.post(
        `http://localhost:3001/sms-gateways/${id}/disable`
      );

      loadGatewayManagement();
    } catch (error) {
      console.error(error);
    }
  };

  const pauseGateway = async (id: number) => {
    try {
      await axios.post(
        `http://localhost:3001/sms-gateways/${id}/pause`
      );

      loadGatewayManagement();
    } catch (error) {
      console.error(error);
    }
  };

  const resumeGateway = async (id: number) => {
    try {
      await axios.post(
        `http://localhost:3001/sms-gateways/${id}/resume`
      );

      loadGatewayManagement();
    } catch (error) {
      console.error(error);
    }
  };

  const updateGatewayRole = async (id: number, role: string) => {
    try {
      await axios.post(
        `http://localhost:3001/sms-gateways/${id}/role`,
        { role }
      );

      loadGatewayManagement();
    } catch (error) {
      console.error(error);
    }
  };

  useEffect(() => {
    loadGatewayManagement();
    loadBlacklist();

    const interval = setInterval(() => {
      loadGatewayManagement();
      loadBlacklist();
    }, 10000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    loadGatewayStatus();

    const interval = setInterval(loadGatewayStatus, 3000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    loadComplaints();

    const interval = setInterval(loadComplaints, 3000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    loadGatewayManagement();

    const interval = setInterval(
      loadGatewayManagement,
      10000
    );

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const interval = setInterval(
      () => setNow(Date.now()),
      1000
    );

    return () => clearInterval(interval);
  }, []);

  const elapsedText = () => {
    if (!gateway.lastHeartbeat) return "-";

    const difference = Math.max(
      0,
      Math.floor(
        (now -
          new Date(
            gateway.lastHeartbeat
          ).getTime()) /
          1000
      )
    );

    if (difference < 60) {
      return `${difference} seconds ago`;
    }

    return `${Math.floor(
      difference / 60
    )}m ${difference % 60}s ago`;
  };

  const formatLabel = (value: string) =>
    value
      .replaceAll("_", " ")
      .replace(/\b\w/g, (letter) =>
        letter.toUpperCase()
      );

  const formatDateTime = (
    value: string | null
  ) => {
    if (!value) return "-";

    return new Date(value).toLocaleString();
  };

  const statusClass = (status: string) => {
    if (
      status === "online" ||
      status === "approved"
    ) {
      return "bg-green-50 text-green-700";
    }

    if (
      status === "offline" ||
      status === "rejected" ||
      status === "revoked" ||
      status === "disabled"
    ) {
      return "bg-red-50 text-red-700";
    }

    return "bg-amber-50 text-amber-700";
  };

  return (
    <div className="min-h-screen bg-gray-50 px-6 py-12">
      <div className="mx-auto flex max-w-7xl gap-8">
        <aside className="w-64 shrink-0 rounded-xl border border-gray-200 bg-white p-4 shadow-sm h-fit sticky top-6">
          <h2 className="mb-4 text-lg font-semibold">
            SMS Dashboard
          </h2>

          {[
            ["dashboard", "Dashboard"],
            ["gateways", "Gateways"],
            ["activity", "SMS Activity"],
            ["blacklist", "Blacklist"],
            ["settings", "Settings"],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setActivePage(key as any)}
              className={`mb-2 w-full rounded-lg px-4 py-2 text-left ${
                activePage === key
                  ? "bg-blue-600 text-white"
                  : "hover:bg-gray-100"
              }`}
            >
              {label}
            </button>
          ))}
        </aside>

        <main className="flex-1">

        {activePage === "dashboard" && (
          <>
           
            <section className="mb-8">
              <h2 className="mb-5 text-3xl font-bold">
                Dashboard
              </h2>

              <div className="grid gap-6 md:grid-cols-4">
                <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                  <p className="text-sm text-gray-500">Gateway Status</p>
                  <p className="mt-2 text-2xl font-semibold">
                    {gateway.status === "online" ? "🟢 Online" : "🔴 Offline"}
                  </p>
                </div>

                <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                  <p className="text-sm text-gray-500">Pending Queue</p>
                  <p className="mt-2 text-2xl font-semibold">{gateway.queueCount}</p>
                </div>

                <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                  <p className="text-sm text-gray-500">SMS Received</p>
                  <p className="mt-2 text-2xl font-semibold">{gateway.smsReceived}</p>
                </div>

                <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                  <p className="text-sm text-gray-500">Successful Uploads</p>
                  <p className="mt-2 text-2xl font-semibold">{gateway.successfulUploads}</p>
                  
                </div>

                <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                    <p className="text-sm text-gray-500">Failed Uploads</p>
                    <p className="mt-2 text-2xl font-semibold">
                      {gateway.failedUploads}
                    </p>
                  </div>

                  <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                    <p className="text-sm text-gray-500">Last Heartbeat</p>
                    <p className="mt-2 font-semibold">
                      {elapsedText()}
                    </p>
                  </div>
              </div>
            </section>

            <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
              <div className="border-b px-6 py-4">
                <h2 className="text-xl font-semibold">
                  Recent SMS
                </h2>
              </div>

              <table className="w-full">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-4 text-left">Source</th>
                    <th className="px-6 py-4 text-left">Sender</th>
                    <th className="px-6 py-4 text-left">Message</th>
                    <th className="px-6 py-4 text-left">Time</th>
                  </tr>
                </thead>

                <tbody>
                  {complaints.slice(0, 10).map((item) => (
                    <tr
                      key={`${item.source}-${item.sender}-${item.time}`}
                      className="border-t"
                    >
                      <td className="px-6 py-4">{item.source}</td>
                      <td className="px-6 py-4">{item.sender}</td>
                      <td className="px-6 py-4">{item.message}</td>
                      <td className="px-6 py-4">{item.time}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}
        

        {activePage === "gateways" && (
        <section className="mb-12">
          <div className="mb-5">
            <h2 className="text-3xl font-bold">
              SMS Gateway Management
            </h2>

            <p className="mt-1 text-gray-500">
              Read-only gateway registry, device
              information, usage, and configuration.
            </p>
          </div>

          {managementLoading ? (
            <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-gray-500 shadow-sm">
              Loading gateway management data...
            </div>
          ) : management.setupRequired ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-6">
              <h3 className="text-lg font-semibold text-amber-900">
                SMS Gateway Registry Setup Required
              </h3>

              <p className="mt-2 text-sm text-amber-800">
                {management.reason}
              </p>

              <p className="mt-2 text-sm text-amber-800">
                Apply the Phase 2 Supabase migration
                to display registered gateways and
                gateway settings.
              </p>
            </div>
          ) : !management.success ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-800">
              {management.reason}
            </div>
          ) : (
            <>
              
              {management.gateways.length === 0 ? (
                <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-gray-500 shadow-sm">
                  No SMS gateways are registered.
                </div>
              ) : (
                <div className="grid gap-6">
                  {management.gateways.map(
                    (managedGateway) => {
                      const hourlyLimit =
                        managedGateway.settings
                          ?.use_global_settings !==
                          false
                          ? management
                              .globalSettings
                              ?.max_messages_per_hour
                          : managedGateway.settings
                              ?.max_messages_per_hour;

                      const dailyLimit =
                        managedGateway.settings
                          ?.use_global_settings !==
                          false
                          ? management
                              .globalSettings
                              ?.max_messages_per_day
                          : managedGateway.settings
                              ?.max_messages_per_day;

                      return (
                        <article
                          key={managedGateway.id}
                          className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
                        >
                          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
                            <div>
                              <h3 className="text-2xl font-semibold">
                                {
                                  managedGateway.display_name
                                }
                              </h3>

                              <p className="text-sm text-gray-500">
                                {
                                  managedGateway.gateway_code
                                }
                              </p>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              <span
                                className={`rounded-full px-3 py-1 text-sm font-medium ${statusClass(
                                  managedGateway.operational_state
                                )}`}
                              >
                                {formatLabel(
                                  managedGateway.operational_state
                                )}
                              </span>

                              <span
                                className={`rounded-full px-3 py-1 text-sm font-medium ${statusClass(
                                  managedGateway.approval_state
                                )}`}
                              >
                                {formatLabel(
                                  managedGateway.approval_state
                                )}
                              </span>
                              {managedGateway.approval_state !== "approved" && (
                                <button
                                  onClick={() => approveGateway(managedGateway.id)}
                                  className="rounded-full bg-green-600 px-3 py-1 text-sm font-medium text-white hover:bg-green-700"
                                >
                                  Approve
                                </button>
                              )}

                              {managedGateway.approval_state !== "rejected" && (
                                <button
                                  onClick={() => rejectGateway(managedGateway.id)}
                                  className="rounded-full bg-red-600 px-3 py-1 text-sm font-medium text-white hover:bg-red-700"
                                >
                                  Reject
                                </button>
                              )}

                              {managedGateway.is_enabled ? (
                                <button
                                  onClick={() => disableGateway(managedGateway.id)}
                                  className="rounded-full bg-gray-600 px-3 py-1 text-sm font-medium text-white hover:bg-gray-700"
                                >
                                  Disable
                                </button>
                              ) : (
                                <button
                                  onClick={() => enableGateway(managedGateway.id)}
                                  className="rounded-full bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700"
                                >
                                  Enable
                                </button>
                              )}

                              {managedGateway.is_paused ? (
                                <button
                                  onClick={() => resumeGateway(managedGateway.id)}
                                  className="rounded-full bg-yellow-600 px-3 py-1 text-sm font-medium text-white hover:bg-yellow-700"
                                >
                                  Resume
                                </button>
                              ) : (
                                <button
                                  onClick={() => pauseGateway(managedGateway.id)}
                                  className="rounded-full bg-orange-600 px-3 py-1 text-sm font-medium text-white hover:bg-orange-700"
                                >
                                  Pause
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid gap-8 lg:grid-cols-2">
                            
                            <div>
                              <p className="text-sm text-gray-500">
                                Gateway Role
                              </p>

                              <select
                                value={managedGateway.role}
                                onChange={(e) =>
                                  updateGatewayRole(
                                    managedGateway.id,
                                    e.target.value
                                  )
                                }
                                className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1 text-sm"
                              >
                                <option value="incoming_only">
                                  Incoming Only
                                </option>
                                <option value="outgoing_only">
                                  Outgoing Only
                                </option>
                                <option value="hybrid">
                                  Hybrid
                                </option>
                                <option value="backup">
                                  Backup
                                </option>
                                <option value="disabled">
                                  Disabled
                                </option>
                              </select>
                            </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                Local Queue
                              </p>

                              <p className="text-2xl font-semibold">
                                {
                                  managedGateway.local_queue_count
                                }
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                Device
                              </p>

                              <p className="font-medium">
                                {managedGateway.device_model ||
                                  "-"}
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                Android Version
                              </p>

                              <p className="font-medium">
                                {managedGateway.metadata?.androidVersion ?? "-"}
                              </p>
                            </div>
                            <div>
                              <p className="text-sm text-gray-500">
                                App Version
                              </p>

                              <p className="font-medium">
                                {managedGateway.metadata?.appVersion ?? "-"}
                              </p>
                            </div>
                            <div>
                              <p className="text-sm text-gray-500">Gateway Uptime</p>
                              <p className="font-medium">
                                {managedGateway.metadata?.uptimeSeconds != null
                                  ? `${Math.floor(managedGateway.metadata.uptimeSeconds / 3600)}h ${Math.floor((managedGateway.metadata.uptimeSeconds % 3600) / 60)}m`
                                  : "-"}
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                Last Heartbeat
                              </p>

                              <p className="font-medium">
                                {formatDateTime(
                                  managedGateway.last_heartbeat_at
                                )}
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                SIM Provider
                              </p>

                              <p className="font-medium">
                                {managedGateway.metadata?.simProvider ?? "Not set"}
                              </p>
                            </div>
                            <div>
                            <p className="text-sm text-gray-500">
                              Signal Strength
                            </p>

                            <p className="font-medium">
                              {managedGateway.metadata?.signalStrength ?? "Unknown"}
                            </p>
                          </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                Battery
                              </p>

                              <p className="font-medium">
                                {managedGateway.battery_level ??
                                  "-"}
                                {managedGateway.battery_level !==
                                null
                                  ? "%"
                                  : ""}
                              </p>

                              <p className="text-xs text-gray-500">
                                {managedGateway.is_charging ===
                                true
                                  ? "Charging"
                                  : managedGateway.is_charging ===
                                      false
                                    ? "Not charging"
                                    : "Unknown"}
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                Internet
                              </p>

                              <p className="font-medium">
                                {managedGateway.internet_available === true
                                  ? "Available"
                                  : managedGateway.internet_available === false
                                  ? "Unavailable"
                                  : "Unknown"}
                              </p>

                              <p className="mt-2 text-xs text-gray-500">
                                Connection Type
                              </p>

                              <span className="mt-1 inline-flex items-center rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">
                                {managedGateway.metadata?.networkType ?? "Unknown"}
                              </span>
                            </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                Sent This Hour
                              </p>

                              <p className="text-2xl font-semibold">
                                {
                                  managedGateway.sent_this_hour
                                }
                                {hourlyLimit !==
                                  undefined &&
                                hourlyLimit !== null
                                  ? ` / ${hourlyLimit}`
                                  : ""}
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-gray-500">
                                Sent Today
                              </p>

                              <p className="text-2xl font-semibold">
                                {
                                  managedGateway.sent_today
                                }
                                {dailyLimit !==
                                  undefined &&
                                dailyLimit !== null
                                  ? ` / ${dailyLimit}`
                                  : ""}
                              </p>
                            </div>

                            
                            

                            

                            <div>
                              <p className="text-sm text-gray-500">
                                Failed This Hour
                              </p>

                              <p className="text-2xl font-semibold">
                                {
                                  managedGateway.failed_this_hour
                                }
                              </p>
                            </div>
                          </div>

                          <div className="mt-6 border-t border-gray-100 pt-4 text-sm text-gray-500">
                            Enabled:{" "}
                            {managedGateway.is_enabled
                              ? "Yes"
                              : "No"}
                            {" · "}
                            Paused:{" "}
                            {managedGateway.is_paused
                              ? "Yes"
                              : "No"}
                            {" · "}
                            Backup active:{" "}
                            {managedGateway.backup_active
                              ? "Yes"
                              : "No"}
                            {" · "}
                            Configuration version:{" "}
                            {
                              managedGateway.configuration_version
                            }
                          </div>

                          {managedGateway.last_error && (
                            <div className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                              Last error:{" "}
                              {
                                managedGateway.last_error
                              }
                            </div>
                          )}
                        </article>
                      );
                    }
                  )}
                </div>
              )}
            </>
            )}
        </section>
        )}

        {activePage === "activity" && (
        <section>
          <h2 className="mb-5 text-3xl font-bold">
            Current SMS Activity
          </h2>

          <div className="mb-8 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <h3 className="mb-4 text-xl font-semibold">
              Gateway Statistics
            </h3>

            <div className="grid gap-4 md:grid-cols-4">
              <div>
                <p className="text-sm text-gray-500">
                  SMS Received
                </p>

                <p className="text-2xl font-semibold">
                  {gateway.smsReceived}
                </p>
              </div>

              <div>
                <p className="text-sm text-gray-500">
                  Successful Uploads
                </p>

                <p className="text-2xl font-semibold text-green-600">
                  {gateway.successfulUploads}
                </p>
              </div>

              <div>
                <p className="text-sm text-gray-500">
                  Failed Uploads
                </p>

                <p className="text-2xl font-semibold text-red-600">
                  {gateway.failedUploads}
                </p>
              </div>

              <div>
                <p className="text-sm text-gray-500">
                  Last SMS
                </p>

                <p className="font-medium">
                  {gateway.lastSmsReceived || "-"}
                </p>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
            <table className="w-full">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-4 text-left font-semibold">
                    Source
                  </th>

                  <th className="px-6 py-4 text-left font-semibold">
                    Sender
                  </th>

                  <th className="px-6 py-4 text-left font-semibold">
                    Message
                  </th>

                  <th className="px-6 py-4 text-left font-semibold">
                    Received
                  </th>
                </tr>
              </thead>

              <tbody>
                {complaints.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="py-10 text-center text-gray-500"
                    >
                      No complaints received.
                    </td>
                  </tr>
                ) : (
                  complaints.map(
                    (item) => (
                      <tr
                        key={`${item.source}-${item.sender}-${item.time}-${item.message}`}
                        className="border-t hover:bg-gray-50"
                      >
                        <td className="px-6 py-4">
                          <span className="rounded-full border border-gray-300 px-3 py-1 text-sm">
                            {item.source}
                          </span>
                        </td>

                        <td className="px-6 py-4">
                          {item.sender}
                        </td>

                        <td className="px-6 py-4">
                          {item.message}
                        </td>

                        <td className="px-6 py-4 text-gray-500">
                          {item.time}
                        </td>
                      </tr>
                    )
                  )
                )}
              </tbody>
            </table>
          </div>
               </section>
                )}

                {activePage === "blacklist" && (
                  <section>
                    <h2 className="mb-5 text-3xl font-bold">
                      SMS Blacklist
                    </h2>

                    <div className="mb-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                    <h3 className="mb-4 text-xl font-semibold">
                      SMS Blacklist
                    </h3>

                    <div className="mb-4 grid gap-3 md:grid-cols-3">
                      <input
                        type="text"
                        placeholder="Phone Number"
                        value={blacklistNumber}
                        onChange={(e) =>
                          setBlacklistNumber(e.target.value)
                        }
                        className="rounded-md border border-gray-300 px-3 py-2"
                      />

                      <input
                        type="text"
                        placeholder="Reason"
                        value={blacklistReason}
                        onChange={(e) =>
                          setBlacklistReason(e.target.value)
                        }
                        className="rounded-md border border-gray-300 px-3 py-2"
                      />

                      <button
                        onClick={addBlacklist}
                        className="rounded-md bg-blue-600 px-4 py-2 text-white hover:bg-blue-700"
                      >
                        Add
                      </button>
                    </div>

                    {blacklist.length === 0 ? (
                      <p className="text-sm text-gray-500">
                        No blacklisted numbers.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {blacklist.map((entry) => (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between rounded border p-3"
                          >
                            <div>
                              <p className="font-medium">
                                {entry.phone_number}
                              </p>

                              <p className="text-sm text-gray-500">
                                {entry.reason || "-"}
                              </p>
                            </div>

                            <div className="flex gap-2">
                              <button
                                onClick={() =>
                                  toggleBlacklist(
                                    entry.id,
                                    entry.is_active
                                  )
                                }
                                className="rounded bg-yellow-600 px-3 py-1 text-white"
                              >
                                {entry.is_active
                                  ? "Disable"
                                  : "Enable"}
                              </button>

                              <button
                                onClick={() => {
                                  if (window.confirm("Delete this blacklist entry?")) {
                                    deleteBlacklist(entry.id);
                                  }
                                }}
                                className="rounded bg-red-600 px-3 py-1 text-white"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  </section>
                )}

                {activePage === "settings" && (
                  <section>
                    <h2 className="mb-5 text-3xl font-bold">
                      SMS Settings
                    </h2>

                    <div className="mb-6 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
                    <h3 className="mb-4 text-xl font-semibold">
                      Universal SMS Settings
                    </h3>

                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <p className="text-sm text-gray-500">
                          Hourly Limit
                        </p>

                        <p className="text-2xl font-semibold">
                          {
                            management.globalSettings?.max_messages_per_hour
 
                          }
                        </p>
                      </div>

                      <div>
                        <p className="text-sm text-gray-500">
                          Daily Limit
                        </p>

                        <p className="text-2xl font-semibold">
                          {
                            management.globalSettings?.max_messages_per_day                         
                          }
                        </p>
                      </div>

                      <div>
                        <p className="text-sm text-gray-500">
                          Minimum Send Interval
                        </p>

                        <p className="text-2xl font-semibold">
                          {
                            management.globalSettings?.min_send_interval_seconds
                          }
                          s
                        </p>
                      </div>

                      <div>
                        <p className="text-sm text-gray-500">
                          Heartbeat Timeout
                        </p>

                        <p className="text-2xl font-semibold">
                          {
                            management.globalSettings?.heartbeat_timeout_seconds
                          }
                          s
                        </p>
                      </div>
                    </div>
                  </div>
                  </section>
                )}

                </main>
    </div>
  </div>
  );
}

export default App;
