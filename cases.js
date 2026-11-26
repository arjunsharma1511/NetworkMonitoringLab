"use strict";

const hosts = {
  staff: ["10.20.4.25", "Staff laptop"],
  finance: ["10.20.4.38", "Finance laptop"],
  backup: ["10.20.8.14", "Backup server"],
  resolver: ["10.20.1.53", "Office resolver"],
  jump: ["10.20.9.10", "Admin jump host"],
  server: ["10.20.8.20", "File server"],
  print: ["10.20.4.44", "Print controller"],
  lab: ["10.20.4.71", "Training laptop"],
  portal: ["198.51.100.20", "Portal"],
  storage: ["198.51.100.46", "Approved storage"],
  transit: ["198.51.100.82", "External service"],
  internet: ["203.0.113.9", "External peer"],
  health: ["198.51.100.67", "Health collector"],
  shared: ["203.0.113.18", "Shared host"],
  rare: ["203.0.113.90", "External host"]
};

function trace(start, rows) {
  const [hour, minute, second] = start.split(":").map(Number);
  const midnight = (hour * 3600 + minute * 60 + second) * 1000;
  return rows.map(([offset, source, destination, protocol, sourcePort, port, length, summary], index) => ({
    id: index + 1, offset, source, destination, protocol, sourcePort, port, length, summary,
    time: new Date(midnight + offset).toISOString().slice(11, 23)
  }));
}

function record(id, kind, title, source, text) {
  return { id, kind, title, source, text };
}

function task(title, scope, packets, records, options, answer, explanation, hint) {
  return { title, scope, packets, records, options, answer, explanation, hint };
}

const cases = [
  {
    name: "The morning baseline",
    topic: "Read packet fields",
    brief: "A staff laptop opens the approved portal at the start of the day. Follow name resolution, connection setup and encrypted traffic. The sensor observes a selected part of the office network.",
    packets: trace("08:55:00", [
      [0, "finance", "resolver", "DNS", 52110, 53, 77, "Query A mail.example"],
      [250, "staff", "resolver", "DNS", 53010, 53, 78, "Query A portal.example · ID 0x1032"],
      [285, "resolver", "staff", "DNS", 53, 53010, 94, "Response A portal.example → 198.51.100.20 · ID 0x1032"],
      [520, "staff", "portal", "TCP", 51522, 443, 74, "SYN · connection request"],
      [591, "portal", "staff", "TCP", 443, 51522, 74, "SYN, ACK · server reply"],
      [595, "staff", "portal", "TCP", 51522, 443, 66, "ACK · connection setup completes"],
      [648, "staff", "portal", "TLS", 51522, 443, 372, "Client Hello · TLS setup"],
      [860, "portal", "staff", "TLS", 443, 51522, 1180, "Encrypted TLS record"],
      [1020, "finance", "portal", "TCP", 51911, 443, 74, "SYN · another workstation"]
    ]),
    records: [
      record("B1", "Baseline", "Morning portal use", "Service inventory · reviewed 2026-11-15", "Staff laptops normally use the resolver and then connect to portal.example over TLS on TCP/443."),
      record("L1", "Service log", "Finance mail lookup", "Resolver summary · 2026-11-16 08:55 UTC", "The finance laptop requested mail.example. This concerns a different device and service.")
    ],
    tasks: [
      task("Find the name lookup", "Scope: 10.20.4.25 and DNS. Pin the portal query and its matching answer. Leave supporting records unpinned for this task.", [2, 3], [],
        ["The laptop asks the resolver for an address and receives one.", "The resolver sends the browser a password.", "The DNS answer proves a web session completed."], 0,
        "Packets 2 and 3 share the same DNS transaction ID. The reply reverses direction and provides the portal address.", "Filter on the staff IP and DNS. Compare the transaction ID and direction."),
      task("Read a TCP exchange", "Scope: the staff laptop and portal. Pin the first two TCP setup packets for source/destination port 51522.", [4, 5], [],
        ["Both packets originate at the portal.", "The laptop sends SYN to port 443 and the portal replies with SYN, ACK.", "A DNS reply and a TCP reply are interchangeable."], 1,
        "The server reply uses source port 443 and sends back to the laptop’s original source port.", "Filter the staff IP and TCP. Compare the first two flags and both ports."),
      task("Explain the encrypted traffic", "Pin the TLS setup packet sent by the staff laptop and the baseline record covering expected portal use.", [7], ["B1"],
        ["The packet exposes the full page content.", "Port 443 proves the laptop is safe.", "TLS setup is consistent with expected portal use. The capture does not show the page contents."], 2,
        "A TLS Client Hello shows setup activity. Encrypted application contents and endpoint safety require other evidence.", "Look for Client Hello and the approved portal baseline.")
    ]
  },
  {
    name: "Two uploads",
    topic: "Compare with normal",
    brief: "A monitoring summary reports two outbound transfers on TCP/443. Sampled packets identify the paths, and firewall flow records provide the total bytes. Decide which transfer deserves a closer look.",
    packets: trace("01:59:50", [
      [600, "staff", "resolver", "DNS", 53410, 53, 77, "Query A portal.example"],
      [10000, "backup", "storage", "TCP", 53002, 443, 74, "SYN · scheduled upload path"],
      [10072, "storage", "backup", "TCP", 443, 53002, 74, "SYN, ACK"],
      [11100, "backup", "storage", "TLS", 53002, 443, 1432, "Sampled encrypted outbound data"],
      [820000, "finance", "transit", "TCP", 50770, 443, 74, "SYN · separate connection"],
      [820091, "transit", "finance", "TCP", 443, 50770, 74, "SYN, ACK"],
      [820912, "finance", "transit", "TLS", 50770, 443, 1450, "Sampled encrypted outbound data"],
      [821010, "portal", "staff", "TLS", 443, 50550, 423, "Encrypted portal reply"]
    ]),
    records: [
      record("B2", "Baseline", "Approved backup schedule", "Backup runbook · reviewed 2026-11-15", "Backup server 10.20.8.14 uploads 2–4 GiB to 198.51.100.46 between 02:00 and 02:30 UTC. Finance laptops usually send under 25 MiB overnight to approved services."),
      record("F2A", "Flow log", "Backup upload total", "Edge firewall flow export · 2026-11-16", "02:00–02:08 UTC · 10.20.8.14 → 198.51.100.46 TCP/443 · 3.1 GiB outbound."),
      record("F2B", "Flow log", "Finance upload total", "Edge firewall flow export · 2026-11-16", "02:13–02:19 UTC · 10.20.4.38 → 198.51.100.82 TCP/443 · 820 MiB outbound. Destination is absent from the supplied approved list.")
    ],
    tasks: [
      task("Recognise the approved backup", "Pin the sampled encrypted packet sent by the backup server. Pin the baseline and the matching backup flow record.", [4], ["B2", "F2A"],
        ["Every 3 GiB transfer requires the same response.", "The host, time, destination and volume fit the backup baseline.", "The sample packet itself contains 3.1 GiB."], 1,
        "The backup flow fits the known job. The packet confirms the path, while the flow log gives total bytes.", "Match the backup source and approved destination across all three pieces."),
      task("Find the deviation", "Scope: the finance laptop at about 02:13 UTC. Pin its sampled encrypted outbound packet, the baseline and the relevant flow record.", [7], ["B2", "F2B"],
        ["Review the finance transfer because its volume and destination differ from normal.", "Close the case because TCP/443 is common.", "The packet proves exactly which files were sent."], 0,
        "The destination and volume depart from the finance baseline. Ask the device owner and check endpoint or application logs.", "Filter the finance IP and TLS, then compare the capture time with the flow interval."),
      task("Report the limits of your data", "Pin the finance outbound encrypted sample and the firewall record that reports its total bytes.", [7], ["F2B"],
        ["Each visible packet represents all 820 MiB.", "The firewall record names the files.", "Firewall telemetry reports 820 MiB outbound. The sample does not identify the files or establish intent."], 2,
        "A scoped note says where the volume number came from and preserves the unknowns.", "The evidence needed here is the sample and byte total. Leave the baseline unpinned.")
    ]
  },
  {
    name: "The login burst",
    topic: "Match packets with logs",
    brief: "The file server permits administration from the jump host. Several SSH sessions originate elsewhere. Packet summaries show encrypted transport events. Use the identity log for sign-in outcomes.",
    packets: trace("09:12:00", [
      [0, "jump", "server", "TCP", 50100, 22, 74, "SYN · admin jump host"],
      [80, "server", "jump", "TCP", 22, 50100, 74, "SYN, ACK"],
      [200, "jump", "server", "SSH", 50100, 22, 168, "SSH encrypted session data"],
      [6000, "internet", "server", "TCP", 56102, 22, 74, "SYN · external peer"],
      [6090, "server", "internet", "TCP", 22, 56102, 74, "SYN, ACK"],
      [6370, "internet", "server", "SSH", 56102, 22, 188, "SSH encrypted session data"],
      [10000, "internet", "server", "SSH", 56105, 22, 190, "SSH encrypted data · another session"],
      [14100, "internet", "server", "SSH", 56106, 22, 183, "SSH encrypted data · another session"],
      [15000, "staff", "portal", "TLS", 51522, 443, 482, "Portal traffic"]
    ]),
    records: [
      record("B3", "Baseline", "Approved administration path", "Server inventory · reviewed 2026-11-15", "The assigned IT administrator uses jump host 10.20.9.10 for file-server SSH. External administration is outside the approved path."),
      record("A3A", "Identity log", "Approved admin login", "File server authentication · 2026-11-16 09:12:01 UTC", "Source 10.20.9.10 · account ops-admin · success · approval CHG-104."),
      record("A3B", "Identity log", "External failures", "File server authentication · 2026-11-16 09:12:07–09:12:15 UTC", "six failures for backup-service · no success in this log window.")
    ],
    tasks: [
      task("Verify the normal admin path", "Scope: SSH from 10.20.9.10. Pin the jump host’s encrypted SSH packet, the baseline and the successful login record.", [3], ["B3", "A3A"],
        ["Transport and identity records agree with approved administration.", "A SYN packet is the same as successful authentication.", "All SSH traffic should be treated as malicious."], 0,
        "The packet shows the communication path. The identity log confirms the successful login and ticket.", "Find the SSH row sourced by the jump host and the matching identity log."),
      task("Follow the external attempts", "Pin the first and last encrypted SSH packets from 203.0.113.9 and the identity log that covers the burst.", [6, 8], ["A3B"],
        ["The external peer logged in successfully.", "The packet count is the exact failure count.", "The external peer exchanged SSH traffic and the server logged repeated failures."], 2,
        "Pinning the first and last samples scopes the transport evidence. The identity log supplies six failures.", "Use the external IP and SSH filter. Choose both ends of the observed encrypted sequence."),
      task("Choose a careful escalation note", "Pin the external SYN, matching SYN, ACK and the external identity log. Separate the connection from the sign-in.", [4, 5], ["A3B"],
        ["The SYN, ACK means credentials passed.", "The service responded and six failures were logged. Investigate exposure and related activity; no success is shown in this window.", "The sensor blocked every authentication attempt."], 1,
        "Reachability and authentication are different questions. This note records each with the right source and a bounded conclusion.", "Use TCP for the two setup rows, then check which record can establish login success or failure.")
    ]
  },
  {
    name: "The repeating signal",
    topic: "Measure timing",
    brief: "A print controller and a training laptop both send traffic at regular intervals. Compare the two patterns with the asset baseline before interpreting the timing.",
    packets: trace("10:20:00", [
      [0, "print", "health", "UDP", 55101, 7777, 91, "Device health check"],
      [450, "lab", "transit", "TCP", 51002, 8443, 74, "SYN · recurrence sample"],
      [510, "transit", "lab", "TCP", 8443, 51002, 74, "SYN, ACK"],
      [30000, "print", "health", "UDP", 55101, 7777, 91, "Repeat device health check"],
      [30450, "lab", "transit", "TCP", 51007, 8443, 74, "SYN · recurrence sample"],
      [40000, "staff", "portal", "TLS", 51522, 443, 432, "Portal traffic"],
      [60000, "print", "health", "UDP", 55101, 7777, 91, "Repeat device health check"],
      [60450, "lab", "transit", "TCP", 51015, 8443, 74, "SYN · recurrence sample"]
    ]),
    records: [
      record("B4", "Baseline", "Approved device heartbeat", "Device inventory · reviewed 2026-11-15", "Print controller 10.20.4.44 sends status to health collector 198.51.100.67 on UDP/7777 every 30 seconds."),
      record("E4", "Endpoint note", "Training laptop inventory", "Endpoint owner · 2026-11-16", "10.20.4.71 has no approved scheduled TCP/8443 job to 198.51.100.82. Process attribution is pending."),
      record("L4", "Change log", "Portal update", "Web team · 2026-11-16", "An approved portal content update ran on the standard portal. It did not involve the training laptop or the print controller.")
    ],
    tasks: [
      task("Time a known heartbeat", "Pin all three print-controller packets to UDP/7777 and the approved heartbeat record.", [1, 4, 7], ["B4"],
        ["The packets are 10 seconds apart.", "The 30-second interval matches the approved controller heartbeat.", "The repeated interval proves the controller is compromised."], 1,
        "Regular timing is expected when an approved health monitor sends a periodic status update.", "Filter the controller IP, UDP and destination port 7777. Subtract consecutive timestamps."),
      task("Time the other sequence", "Pin all three outbound SYN packets from 10.20.4.71 to TCP/8443 and the training laptop’s inventory note.", [2, 5, 8], ["E4"],
        ["The sequence is about 30 seconds apart and lacks an approved job in the supplied inventory.", "The TCP reply is another outbound SYN.", "All TCP/8443 traffic proves malware."], 0,
        "The timing and missing business context warrant investigation. Identify the process that initiated the traffic.", "Use destination port 8443 to exclude the incoming reply."),
      task("Compare before concluding", "Pin the first packet of each repeating sequence. Pin both records that explain their business context.", [1, 2], ["B4", "E4"],
        ["Both are normal because their timing is similar.", "Both are malicious because the ports are unusual.", "The same cadence has different meanings for these assets. Investigate the laptop and validate its process."], 2,
        "Timing is one clue. Host role, approved destination, protocol and owner context make the two patterns different.", "Compare the two devices. Pin the two starting packets and the two records about those devices.")
    ]
  },
  {
    name: "Two intelligence matches",
    topic: "Check age and relevance",
    brief: "Two lookups return external addresses. One IP was listed months ago and now hosts several services. A recent bulletin names the second domain directly. Determine what the capture actually supports.",
    packets: trace("11:40:00", [
      [0, "finance", "resolver", "DNS", 53030, 53, 80, "Query A docs.example · ID 0x2110"],
      [30, "resolver", "finance", "DNS", 53, 53030, 96, "Response A docs.example → 203.0.113.18 · ID 0x2110"],
      [300, "finance", "shared", "TLS", 51200, 443, 401, "Client Hello · sample from finance laptop"],
      [2500, "lab", "resolver", "DNS", 53040, 53, 84, "Query A sync-check.example · ID 0x2115"],
      [2529, "resolver", "lab", "DNS", 53, 53040, 100, "Response A sync-check.example → 203.0.113.90 · ID 0x2115"],
      [3400, "lab", "rare", "TCP", 51402, 443, 74, "SYN · connection attempt"],
      [3500, "rare", "lab", "TCP", 443, 51402, 66, "RST, ACK · connection refused"],
      [4100, "staff", "portal", "TLS", 50121, 443, 948, "Encrypted portal record"]
    ]),
    records: [
      record("I5A", "Intelligence", "Old IP entry", "Internal archive · last seen 2026-03-07 · low confidence", "203.0.113.18 was associated with a retired case. The IP is shared hosting and no active match is verified."),
      record("B5", "Baseline", "Approved document host", "Service owner · reviewed 2026-11-15", "Finance staff are expected to use docs.example. The owner's inventory lists 203.0.113.18 as a current shared hosting address."),
      record("I5B", "Intelligence", "Recent domain advisory", "Approved training intel desk · last seen 2026-11-15 · high confidence", "sync-check.example was observed in a confirmed incident elsewhere. The report names this exact domain. Verify local exposure with your own telemetry.")
    ],
    tasks: [
      task("Review an old IP match", "Pin the finance DNS answer and finance TLS sample. Pin the old IP entry and the approved document host record.", [2, 3], ["I5A", "B5"],
        ["The IP match is old and nonspecific, and current owner context supports approved use.", "An IP can never be shared by services.", "The archive proves the finance laptop is compromised."], 0,
        "Current service context matters when an older, low-confidence record names a shared address.", "Check both record dates. Relate the DNS answer to the finance connection."),
      task("Find the exact domain match", "Pin the training laptop’s query and its DNS answer. Pin the recent domain advisory.", [4, 5], ["I5B"],
        ["The lookup proves sensitive data left the laptop.", "The exact domain matches recent approved intelligence. Check for related connection and endpoint evidence.", "The older shared IP is a better match to this query."], 1,
        "You can record the exact indicator, source, date and host in scope. DNS by itself establishes a lookup.", "Compare the domain in both packets with the domain in the advisory."),
      task("Separate lookup from successful connection", "Pin the outbound SYN and received RST, ACK to the domain’s returned address. Pin the exact-match advisory.", [6, 7], ["I5B"],
        ["The SYN alone proves a successful session.", "The RST, ACK confirms that a file was downloaded.", "The attempt received a reset. This sequence shows no established session or transfer."], 2,
        "A recent indicator and a connection attempt warrant review. The observed reply bounds the conclusion.", "Use TCP and the training laptop IP. Check the server’s response flags.")
    ]
  },
  {
    name: "Final shift",
    topic: "Build a defensible finding",
    brief: "An analyst has asked about FIN-LT-38 between 14:02 and 14:04 UTC. A second laptop also queried the domain. Start with the scoped host, then correlate network activity with endpoint records before writing your hand-off.",
    packets: trace("14:02:00", [
      [0, "lab", "resolver", "DNS", 54110, 53, 84, "Query A sync-check.example · ID 0x3001"],
      [35, "resolver", "lab", "DNS", 53, 54110, 84, "Response NXDOMAIN · no address · ID 0x3001"],
      [12000, "finance - FIN-LT-38", "resolver", "DNS", 54120, 53, 84, "Query A sync-check.example · ID 0x3002"],
      [12031, "resolver", "finance - FIN-LT-38", "DNS", 53, 54120, 100, "Response A sync-check.example → 203.0.113.90 · ID 0x3002"],
      [13000, "finance", "rare", "TCP", 51691, 443, 74, "SYN"],
      [13073, "rare", "finance", "TCP", 443, 51691, 74, "SYN, ACK"],
      [13080, "finance", "rare", "TCP", 51691, 443, 66, "ACK"],
      [13163, "finance", "rare", "TLS", 51691, 443, 414, "Client Hello"],
      [13522, "finance", "rare", "TLS", 51691, 443, 972, "Encrypted TLS record"],
      [42000, "staff", "portal", "TLS", 51919, 443, 546, "Approved portal traffic"]
    ]),
    records: [
      record("E6", "Endpoint log", "FIN-LT-38 process event", "Endpoint sensor · 2026-11-16 14:02:13 UTC", "FIN-LT-38 (10.20.4.38) observed an unexpected unsigned process originating from the user’s temporary folder. The same process initiated the connection to 203.0.113.90:443."),
      record("I6", "Intelligence", "Exact domain advisory", "Approved training intel desk · last seen 2026-11-15 · high confidence", "sync-check.example appears in a recent confirmed incident elsewhere. Independent local evidence is required to judge this case."),
      record("B6", "Baseline", "Finance connectivity profile", "Asset inventory · reviewed 2026-11-15", "FIN-LT-38 normally reaches the portal and approved document host. This domain and destination are not listed."),
      record("T6", "Change log", "Training laptop validation", "Training team · 2026-11-16", "The training laptop 10.20.4.71 had approval to test DNS policy at 14:02 UTC. It received NXDOMAIN and no outgoing connection to 203.0.113.90 appears in the supplied window.")
    ],
    tasks: [
      task("Keep the correct device in scope", "Pin FIN-LT-38’s DNS query and its matching answer. Pin the finance connectivity profile.", [3, 4], ["B6"],
        ["The first occurrence in the table must belong to the finance laptop.", "The finance laptop received an address. The training laptop has a different source and DNS outcome.", "NXDOMAIN confirms a successful connection."], 1,
        "Match the device, transaction ID and window before combining records.", "Filter the finance address and DNS. The finance pair uses ID 0x3002."),
      task("Correlate the socket with the process", "Pin the finance TLS Client Hello and first encrypted TLS record to the returned address. Pin the corresponding endpoint event and exact domain advisory.", [8, 9], ["E6", "I6"],
        ["The TLS connection proves the archive contents were stolen.", "The advisory supplies the process name by itself.", "Network and endpoint evidence point to the same finance host and destination. The fresh domain match increases concern."], 2,
        "The host, time and destination align across sources. The packet does not expose the encrypted contents.", "Use finance IP and TLS, then compare the destination and time against the endpoint event."),
      task("Brief the next analyst", "Pin the finance DNS answer and its encrypted outbound record. Pin the endpoint event, current advisory and finance baseline.", [4, 9], ["E6", "I6", "B6"],
        ["Escalate the correlated finance activity. Record host, time, destination and process evidence. Content and wider impact remain unknown.", "Confirm that all finance files left the network.", "Treat the training laptop and finance laptop as the same incident host."], 0,
        "Your hand-off is specific, evidence-backed and honest about the remaining gaps. Preserve those records and scope other hosts separately.", "Use the finance evidence chain from the DNS reply to encrypted traffic. Leave the unrelated training change off the board.")
    ]
  }
];
