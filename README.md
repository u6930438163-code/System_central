# System_central

Aplikacja MitekOS ShadowVM zawiera panel operatora, czat, mostek WebSocket pod `/ws/live-transmission`, moduły wirtualnego systemu i lokalny serwer MCP po stdio. Procesy, pliki VM i telemetria mostka są modelowane w aplikacji. Ich status nie potwierdza połączenia z zewnętrzną maszyną. Potwierdzenie stanu sieci dostarcza oddzielny monitor hosta z Linuksem.

## Uruchomienie lokalne

Użyj Node.js 24 i Bun 1.4.5. Zmienne z `.env.example` ustaw w środowisku procesu lub magazynie sekretów hosta. Plik jest wzorem. Nie wstawiaj kluczy do kodu, zmiennych `VITE_*` ani argumentów wiersza poleceń.

```bash
bun install --frozen-lockfile --ignore-scripts
npm run dev
```

Otwórz `http://127.0.0.1:3000`. Domyślnie serwer nasłuchuje na IPv4 loopback. Na zaufanej, jednoosobowej stacji ustaw hasło operatora podczas pierwszego bezpośredniego wejścia. Na współdzielonym komputerze ustaw losowy `SHADOW_ADMIN_TOKEN` przed pierwszym startem. Token ma pierwszeństwo przed zapisanym hasłem. Użyj co najmniej 32 losowych znaków ASCII bez spacji. Uszkodzony rekord hasła blokuje ponowną inicjalizację przez przeglądarkę.

Do uruchomienia wersji produkcyjnej zbuduj interfejs jako użytkownik aplikacji.

```bash
npm run build
NODE_ENV=production npm start
```

## Dostęp sieciowy

| Tryb | Warunki | Dostęp |
| --- | --- | --- |
| Lokalny | Bez ustawień zdalnych | Tylko bezpośrednio przez loopback. Bez potwierdzenia hosta działa czat lokalny. |
| Double VPN | Izolacja Linux, `SHADOW_VPN_EXIT_IP`, `SHADOW_ADMIN_TOKEN` i zbudowany `dist` | Jeden dedykowany adres klienta widziany przez serwer w tunelu. Bez pośrednika. |
| Podgląd HTTPS | `SHADOW_PREVIEW_ORIGIN`, `SHADOW_PREVIEW_PROXY_IP`, `SHADOW_ADMIN_TOKEN` i zbudowany `dist` | Tylko wskazany serwer proxy oraz dokładny adres aplikacji. |

Oba tryby zdalne wymagają tokena o długości od 32 do 256 znaków ASCII bez spacji. Nie można ich łączyć. Serwer odrzuca zdalną konfigurację pierwszego hasła. Kontrola dostępu obejmuje HTTP, sondę stanu i WebSocket. Vite służy wyłącznie do lokalnego programowania.

### Podgląd za proxy

Ustaw `SHADOW_PREVIEW_ORIGIN` na pełny origin HTTPS podglądu bez końcowego ukośnika, ścieżki i symboli wieloznacznych. W `SHADOW_PREVIEW_PROXY_IP` wpisz stały adres bezpośredniego, zaufanego proxy. Proxy ma usuwać dostarczone przez klienta nagłówki przekazywania i ustawiać pojedyncze `X-Forwarded-Proto: https`. Powinno zachować publiczny Host lub podać dokładny publiczny `X-Forwarded-Host` przy lokalnym Host. Ogranicz dostęp do portu backendu na zaporze i ustaw uwierzytelnianie na bramie. Nie ufaj współdzielonemu adresowi, za którym inne usługi mogą kontrolować nagłówki.

Osadzanie panelu w ramce dopuszcza tylko własny origin i `https://aistudio.google.com` w trybie podglądu. Jeśli środowisko AI Studio nie zapewnia stałego proxy i zgodnych nagłówków, ten tryb odrzuci żądania. Podgląd nie daje potwierdzenia Double VPN.

### Dwa tunele WireGuard

Launcher wymaga własnego hosta Linux, iproute2, wireguard-tools, nftables i util-linux. Użyj osobnego konta aplikacji bez uprawnień administratora. Przygotuj dwa pliki formatu `wg setconf` z jednym peerem każdy, różnymi numerycznymi adresami IPv4 i uprawnieniami root 0400 lub 0600. Pierwszy peer musi mieć w AllowedIPs adres drugiego, a drugi trasę `0.0.0.0/0`. Ustaw dedykowany adres IPv4 klienta w `SHADOW_VPN_EXIT_IP`. Przed uruchomieniem zweryfikuj konfigurację po obu stronach tunelu i przygotuj `dist`.

```bash
sudo --preserve-env=SHADOW_VPN_EXIT_IP,SHADOW_ADMIN_TOKEN,GEMINI_API_KEY \
  bash scripts/run-double-vpn.sh APP_USER /bezpieczna/sciezka/hop1.conf /bezpieczna/sciezka/hop2.conf HOP1_CIDR HOP2_CIDR DNS_IP
```

Launcher tworzy oddzielną przestrzeń sieciową. Monitor sprawdza aktualność handshake obu tuneli oraz odnowienie reguły nftables. Potwierdzenie hosta wygasa po 12 sekundach. Proces aplikacji działa bez uprawnień root i dodatkowych grup. Łącz się przez adres interfejsu serwera w tunelu i właściwy port. Serwer Node obsługuje HTTP wewnątrz tunelu. Cała droga klienta do serwera musi być szyfrowana. Nie wystawiaj portu w sieci publicznej.

Stan na dysku, komendy czatu i przycisk przywracania nie zastępują potwierdzenia hosta. Po utracie potwierdzenia aplikacja odrzuca nowe połączenia VPN i zamyka śledzone gniazda. Air-Gap zatrzymuje ruch wychodzący aplikacji. Zarządzanie przez dopuszczony kanał wejściowy pozostaje dostępne. Zanim udostępnisz usługę, sprawdź na docelowym hoście blokadę po utracie każdego z tuneli i po zatrzymaniu monitora. Sam proces Node nie zastępuje zapory systemowej.

## Dane i sesje

- Aplikacja przechowuje stan, historię rozmów i skróty haseł w `~/.local/state/shadow-si-runtime-mirror` lub katalogu `SHADOW_RUNTIME_STATE_DIR`. Wybierz prywatny katalog poza repozytorium i katalogami udostępnianymi przez serwer. Dane mają prawa 0600, katalogi 0700. Zadbaj o szyfrowanie dysku i kopii zapasowych.
- Sesja trwa do czterech godzin. Kolejne logowanie lub rotacja kluczy odwołuje wcześniejszy token i stare gniazda. Sesja zależy od bezpośredniego adresu połączenia oraz User-Agent. Za proxy adres identyfikuje pośrednika. Obowiązuje limit 12 prób logowania lub konfiguracji hasła na pięć minut.
- API wymaga tokena sesji w `X-Shadow-Session`. Klient używa `X-Shadow-Restore: 1` przy odtwarzaniu sesji z ciasteczka HttpOnly. WebSocket wymaga właściwego Origin i podprotokołów `shadow-session` oraz `shadow-token.<token>`. Wyłącz rejestrowanie ciał logowania, Cookie, Authorization, X-Shadow-Session i Sec-WebSocket-Protocol.
- Lokalny MCP działa przez `node scripts/mcp-stdio.mjs`. Udostępniaj stdio wyłącznie zaufanemu klientowi uruchomionemu na koncie operatora. Narzędzia wykonawcze mogą zmieniać stan aplikacji.
- Po skonfigurowaniu `GEMINI_API_KEY` i potwierdzeniu Double VPN moduł sieciowy może przekazać dostawcy modelu treść rozmowy, kontekst aplikacji i ostatnie wpisy dziennika. Nie umieszczaj tam sekretów. Komendy proponowane przez zewnętrzny model są wyświetlane do sprawdzenia. Wykonanie wymaga bezpośredniego polecenia operatora.
- W tym wydaniu serwer nie wymaga tokena GitHub ani klucza skarbca. Nie udostępniaj ich procesowi aplikacji. Po podejrzeniu ujawnienia sekretu wymień go u dostawcy i uruchom usługę ponownie.

## Kontrola zmian

```bash
npm run check
node scripts/scan-repository-secrets.mjs
node scripts/audit-dependencies.mjs
bash -n scripts/run-double-vpn.sh
```

Audyt zależności porównuje wersje z `bun.lock` z OSV oraz rejestrem npm. Skan sekretów sprawdza typowe wzorce w plikach tekstowych. Przed publikacją przejrzyj także multimedia i historię zmian. Testy korzystają z lokalnych procesów i danych testowych. Nie wykonują operacji administratora na sieci hosta.
