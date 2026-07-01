import { useEffect, useState } from "react";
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

  // Feature 3
  queueCount: number;

  // Feature 4
  smsReceived: number;
  successfulUploads: number;
  failedUploads: number;
  lastSmsReceived: string;
}

function App() {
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
  const [now, setNow] = useState(Date.now());


  const loadComplaints = async () => {
    try {
      const response = await axios.get("http://localhost:3001/complaints");
      setComplaints([...response.data].reverse());
    } catch (error) {
      console.error(error);
    }
  };

  const loadGatewayStatus = async () => {
    try {
      const response = await axios.get(
        "http://localhost:3001/gateway-status"
      );
      setGateway(response.data);
    } catch (error) {
      console.error(error);
    }
  };

  useEffect(() => {
    loadComplaints();
    const interval = setInterval(loadComplaints,3000);
    return ()=>clearInterval(interval);
  },[]);

  useEffect(() => {
    loadGatewayStatus();
    const interval = setInterval(loadGatewayStatus,3000);
    return ()=>clearInterval(interval);
  },[]);

  useEffect(() => {
    const t=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(t);
  },[]);

  const elapsedText=()=>{
    if(!gateway.lastHeartbeat) return "-";
    const diff=Math.floor((now-new Date(gateway.lastHeartbeat).getTime())/1000);
    if(diff<60) return `${diff} seconds ago`;
    return `${Math.floor(diff/60)}m ${diff%60}s ago`;
  };

  return (
    <div className="min-h-screen bg-white px-6 py-12">
      <div className="mx-auto max-w-6xl">

        <h1 className="mb-2 text-center text-5xl font-bold">
          Citizen Helpdesk Dashboard
        </h1>

        <p className="mb-10 text-center text-gray-500">
          Incoming Complaints
        </p>

        {/* Gateway Status Card */}

        <div className="mb-8 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">

          <h2 className="mb-4 text-xl font-semibold">
            SMS Gateway Status
          </h2>

          <div className="grid gap-4 md:grid-cols-4">

            <div>
              <p className="text-sm text-gray-500">
                Gateway
              </p>

              <p className="font-medium">
                {gateway.id}
              </p>
            </div>

            <div>
              <p className="text-sm text-gray-500">
                Status
              </p>

              <p
                className={`font-semibold ${
                  gateway.status === "online"
                    ? "text-green-600"
                    : "text-red-600"
                }`}
              >
                {gateway.status === "online"
                  ? "🟢 Online"
                  : "🔴 Offline"}
              </p>
            </div>

            <div>
              <p className="text-sm text-gray-500">
                Last Seen
              </p>

              <p className="font-medium">
                {gateway.lastHeartbeat ? new Date(gateway.lastHeartbeat).toLocaleTimeString() : "-"}
              </p>

              <p className="mt-2 text-xs text-gray-500">
                {gateway.status==="online" ? `Updated ${elapsedText()}` : `Offline for ${elapsedText()}`}
              </p>
            </div>
            <div>
            <p className="text-sm text-gray-500">
              Pending Queue
            </p>

            <p className="text-2xl font-semibold">
              {gateway.queueCount}
            </p>

            <p className="text-xs text-gray-500">
              SMS
            </p>
          </div>

          </div>

          </div>

        <div className="mb-8 rounded-xl border border-gray-200 bg-white p-5 shadow-sm">

          <h2 className="mb-4 text-xl font-semibold">
            Gateway Statistics
          </h2>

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

        <div className="overflow-hidden rounded-xl border border-gray-200 shadow-sm">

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

                complaints.map((item, index) => (

                  <tr
                    key={index}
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

                ))

              )}

            </tbody>

          </table>

        </div>

      </div>
    </div>
  );
}

export default App;