#!/usr/bin/env bash
# Run only on a Linux host you administer. No changes to host default routes/firewall.
# Outer WG socket is born in host; inner WG socket is born in the isolated namespace.
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
die(){ printf '%s\n' "$*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die 'Run launcher as root; application runs without capabilities.'
[[ $# -ge 5 ]] || die 'Usage: run-double-vpn.sh APP_USER OUTER_WG_CONF INNER_WG_CONF OUTER_CIDR INNER_CIDR [DNS_IPV4]'
for cmd in ip wg nft setpriv flock; do command -v "$cmd" >/dev/null || die "Missing $cmd"; done
[[ ${PORT:-3000} =~ ^[0-9]{1,5}$ ]] || die "Invalid PORT."
user=$1; outer=$2; inner=$3; outer_addr=$4; inner_addr=$5; dns=${6:-}
[[ "$(id -u "$user")" != 0 ]] || die 'APP_USER must not be root.'
[[ -n ${SHADOW_ADMIN_TOKEN:-} && ${#SHADOW_ADMIN_TOKEN} -ge 32 ]] || die 'Set a random SHADOW_ADMIN_TOKEN (at least 32 characters).'
[[ -n ${VAULT_MASTER_KEY:-} && ${#VAULT_MASTER_KEY} -ge 32 ]] || die 'Set a durable random VAULT_MASTER_KEY.'
for file in "$outer" "$inner"; do
 [[ -f "$file" && ! -L "$file" && "$(stat -c %u "$file")" = 0 && "$(stat -c %a "$file")" =~ ^[46]00$ ]] || die 'WireGuard configurations must be root-owned 0400/0600 regular files.'
 [[ $(grep -c '^\[Peer\]' "$file") = 1 ]] || die 'Exactly one peer per WireGuard interface is required.'
 # wg setconf format only (no wg-quick hooks, DNS, routes or shell).
done
endpoint(){ awk -F= '/^[[:space:]]*Endpoint[[:space:]]*=/{gsub(/[[:space:]]/,"",$2); print $2}' "$1"; }
outer_ep=$(endpoint "$outer"); inner_ep=$(endpoint "$inner")
valid_ep(){ [[ $1 =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]{1,5}$ ]]; }
valid_ep "$outer_ep" && valid_ep "$inner_ep" && [[ ${outer_ep%:*} != "${inner_ep%:*}" ]] || die 'Two distinct numeric IPv4 endpoints required (no DNS bootstrap leaks).'
inner_ip=${inner_ep%:*}; inner_port=${inner_ep##*:}
[[ "$inner_port" -gt 0 && "$inner_port" -le 65535 ]] || die 'Invalid inner UDP port.'
[[ -z "$dns" || "$dns" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || die 'DNS must be numeric IPv4.'
ns=shadow-double-vpn; dir=/run/shadow-double-vpn
project=$(cd "$(dirname "$0")/.." && pwd)
install -d -o root -g root -m 0755 "$dir"
exec 9>"$dir/launcher.lock"; flock -n 9 || die 'Launcher already running.'
rm -f "$dir/status.json" "$dir/status.tmp"
ip netns list | grep -q "^$ns\b" && die 'Namespace already exists; inspect before restarting.'
ip link show shadowwg1 >/dev/null 2>&1 && die 'Interface shadowwg1 already exists.'
child=; monitor=
cleanup(){
 [[ -z "$child" ]] || kill "$child" 2>/dev/null || true
 [[ -z "$monitor" ]] || kill "$monitor" 2>/dev/null || true
 rm -f "$dir/status.json"
 ip netns pids "$ns" 2>/dev/null | xargs -r kill 2>/dev/null || true
 ip netns delete "$ns" 2>/dev/null || true
 ip link delete shadowwg1 2>/dev/null || true
 rm -f "/etc/netns/$ns/resolv.conf"; rmdir "/etc/netns/$ns" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
ip netns add "$ns"
ip -n "$ns" link set lo up
ip link add shadowwg1 type wireguard
ip link set shadowwg1 netns "$ns"
ip -n "$ns" link add shadowwg2 type wireguard
ip netns exec "$ns" wg setconf shadowwg1 "$outer"
ip netns exec "$ns" wg setconf shadowwg2 "$inner"
ip netns exec "$ns" wg set shadowwg2 fwmark 0x5348
for iface in shadowwg1 shadowwg2; do
 peer=$(ip netns exec "$ns" wg show "$iface" peers)
 ip netns exec "$ns" wg set "$iface" peer "$peer" persistent-keepalive 25
done
# Only inner WireGuard's marked, encrypted UDP may use the outer interface.
ip netns exec "$ns" nft -f - <<RULES
table inet shadow_vpn {
 # Empty on boot; the kernel expires the permission if the monitor stops.
 set verified_exit { type ifname; flags timeout; }
 chain input { type filter hook input priority filter; policy drop;
  iifname "lo" accept
  iifname "shadowwg1" ip saddr $inner_ip udp sport $inner_port ct state established accept
  iifname @verified_exit ip protocol tcp tcp dport ${PORT:-3000} accept
  iifname @verified_exit meta nfproto ipv4 ct state established,related accept
 }
 chain output { type filter hook output priority filter; policy drop;
  oifname "lo" accept
  oifname "shadowwg1" meta mark 0x5348 ip daddr $inner_ip udp dport $inner_port accept
  oifname @verified_exit meta nfproto ipv4 accept
 }
 chain forward { type filter hook forward priority filter; policy drop; }
}
RULES
ip -n "$ns" address add "$outer_addr" dev shadowwg1
ip -n "$ns" address add "$inner_addr" dev shadowwg2
ip -n "$ns" link set shadowwg1 up
ip -n "$ns" link set shadowwg2 up
ip -n "$ns" route replace "$inner_ip/32" dev shadowwg1
ip -n "$ns" route replace default dev shadowwg2
# Never inherit the host resolver or proxy. DNS is routed inside the exit tunnel.
install -d -m 0755 "/etc/netns/$ns"
printf '%s\n' "${dns:+nameserver $dns}" >/etc/netns/"$ns"/resolv.conf
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY http_proxy https_proxy all_proxy no_proxy NODE_OPTIONS NODE_PATH SSLKEYLOGFILE
namespace=$(ip netns exec "$ns" readlink /proc/self/ns/net)
handshake(){ local ts; ts=$(ip netns exec "$ns" wg show "$1" latest-handshakes | awk 'NR==1 {print $2}'); [[ "$ts" =~ ^[0-9]+$ && "$ts" -gt 0 && $(( $(date +%s) - ts )) -lt 180 ]]; }
monitor_proof(){
 while true; do
  h1=false; h2=false; fw=false
  handshake shadowwg1 && h1=true
  handshake shadowwg2 && h2=true
  # Atomically refresh the kernel's short-lived permission only if both tunnels are alive.
  # If the monitor is killed or stalled, nftables independently closes the exit.
  if [[ $h1 = true && $h2 = true ]]; then
   ip netns exec "$ns" nft -f - <<GATE && fw=true
flush set inet shadow_vpn verified_exit
add element inet shadow_vpn verified_exit { "shadowwg2" timeout 12s }
GATE
  else
   ip netns exec "$ns" nft flush set inet shadow_vpn verified_exit || true
  fi
  printf '{"policy":"shadow-nested-wireguard-v2","namespace":"%s","timestamp":%s000,"hop1":%s,"hop2":%s,"firewall":%s}\n' "$namespace" "$(date +%s)" "$h1" "$h2" "$fw" >"$dir/status.tmp"
  chmod 0644 "$dir/status.tmp"; mv -f "$dir/status.tmp" "$dir/status.json"
  sleep 5
 done
}
monitor_proof & monitor=$!
for i in {1..20}; do [[ -s "$dir/status.json" ]] && break; sleep 0.1; done
[[ -s "$dir/status.json" ]] || die "No host attestation."
cd "$project"
# Keep the application's virtual root tools, but never allow them to change host routes or the firewall.
ip netns exec "$ns" setpriv --reuid="$(id -u "$user")" --regid="$(id -g "$user")" --init-groups --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs env HOME="$(getent passwd "$user" | cut -d: -f6)" HOST=0.0.0.0 npm start &
child=$!; wait "$child"
