# orbital_station — Klient Transmisji na Żywo (`Linux_Shadow_SI_VM`)

Klient transmisji na żywo z serwerem WebSocket (`/ws/live-transmission`) i wsparciem mostka noVNC / RFB dla maszyny wirtualnej `Linux_Shadow_SI_VM` w węźle `orbital_station`.

## Funkcje
- **Transmisja na żywo (WebSocket + noVNC/RFB)**: interaktywny podgląd pulpitu `Linux_Shadow_SI_VM`, przekazywanie myszy i klawiatury, profile jakości (`720p30`, `1080p30`, `1080p60`, `1440p30`), kontrola zasilania VM oraz wykres telemetrii w czasie rzeczywistym.
- **Konsola VM**: zsynchronizowana konsola szeregowa/SSH `root@Linux_Shadow_SI_VM` działająca przez WebSocket.
- **Połączenie i obecność operatorów**: konfiguracja węzła docelowego, trybu transportu (`ws-native` lub zewnętrzny `ws://`/`wss://` noVNC/RFB) oraz lista aktywnych operatorów.
- **Zrzuty ekranu i dziennik zdarzeń**: zapisywanie klatek PNG z transmisji na żywo oraz filtrowalny dziennik synchronizacji i zdarzeń.

## Uruchomienie
```bash
npm install
npm run dev
```

### Ograniczenie dostępu do wyjścia Double VPN

Przed uruchomieniem w izolacji sieciowej ustaw w środowisku serwera `SHADOW_VPN_EXIT_IP` na jeden stały adres IPv4 lub IPv6 wyjścia zarezerwowanego dla operatora. Ustaw też losowy `SHADOW_ADMIN_TOKEN` w magazynie sekretów. Uruchom serwer ponownie po każdej zmianie. W trybie izolacji bez obu ustawień serwer odrzuca dostęp HTTP i WebSocket. Poza izolacją działa tylko bezpośredni dostęp lokalny przez localhost.

Filtr porównuje adres bezpośredniego połączenia. Nie potwierdza liczby węzłów VPN ani nie kontroluje ruchu wychodzącego. Wymuś oba węzły na bramie VPN. Zapewnij szyfrowany transport do serwera. Nie używaj współdzielonego adresu wyjściowego ani adresu proxy.

Podgląd AI Studio za pośrednikiem, zewnętrzne webhooki i sondy HTTP spoza wyjścia zostaną zablokowane. W środowisku z proxy zastosuj ograniczenie na zarządzanej bramie przed proxy i odizoluj serwer od bezpośrednich połączeń. Nie wdrażaj tego wariantu bez potwierdzenia, że serwer widzi dedykowany adres klienta.

## Testy i budowanie
```bash
npm test
npm run lint
npm run build
```

## Bezpieczeństwo dostępu zdalnego

Przed udostępnieniem aplikacji ustaw silny, losowy `SHADOW_ADMIN_TOKEN` w Secrets środowiska (nie w repozytorium). Zdalne API, sesja operatora oraz WebSocket wymagają uwierzytelnienia. W przeglądarce użyj formularza logowania. Dostęp bez tokena jest ograniczony do bezpośredniego, nieproxy'owanego localhost. Nie umieszczaj tokenów, historii rozmów ani prywatnych danych w publicznym GitHub. Plik `data/shadow-si-state.json` pozostaje lokalny w synchronizacji zdalnej. Przy konflikcie Git zachowuje kopie i przerywa push; nie używa force. Audyt znanych podatności: `bun audit`. Instalacja: `bun install --frozen-lockfile`.

## Reguła sieciowa: wyłącznie rzeczywisty Double VPN

Domyślne uruchomienie `npm start` nasłuchuje tylko na 127.0.0.1 i odrzuca zewnętrzne połączenia aplikacji, zdalne powłoki i logowanie Codex bez izolacji. Status zapisany na dysku lub kliknięcie nie aktywują tunelu. Bezpośrednie adresy noVNC są wyłączone. Zdalna synchronizacja jest ograniczona do `u6930438163-code/Repozytorium_Shadow@main`; dane runtime nie są wysyłane do GitHub.

Na własnym hoście Linux (root, iproute2, wireguard-tools, nftables, util-linux) przygotuj dwa **rzeczywiste** pliki konfiguracyjne WireGuard w formacie `wg setconf` (po jednym peerze, numeryczne różne IPv4, prawa 0600, bez sekcji wg-quick). Pierwszy peer musi mieć AllowedIPs obejmujące adres drugiego, drugi peer musi mieć AllowedIPs 0.0.0.0/0. Przygotuj adresy interfejsów oraz opcjonalny DNS osiągalny przez drugi tunel. Wygeneruj silne sekrety SHADOW_ADMIN_TOKEN i VAULT_MASTER_KEY, załaduj je tylko na hoście. Użyj dedykowanego użytkownika bez sudo, dostępu do Docker/socketów hosta ani innych uprawnień administracyjnych.

```bash
sudo --preserve-env=SHADOW_VPN_EXIT_IP,SHADOW_ADMIN_TOKEN,VAULT_MASTER_KEY,GITHUB_TOKEN \
  bash scripts/run-double-vpn.sh APP_USER /bezpieczna/sciezka/hop1.conf /bezpieczna/sciezka/hop2.conf HOP1_CIDR HOP2_CIDR DNS_IP
```

Skrypt tworzy oddzielną przestrzeń sieciową: zewnętrzny socket WireGuard jest przypisany do hosta, drugi tunel zestawiany jest przez pierwszy; nftables pozwala wyłącznie na oznaczony ruch drugiego tunelu przez pierwszy, a ruch aplikacji wyłącznie przez wyjściowy tunel. Polityka DROP obejmuje IPv6 poza loopback, przekazywanie i wszelkie inne interfejsy. Aplikacja działa bez capabilities i no-new-privs. Root monitor weryfikuje ostatni handshake obu peerów. Bez świeżego dowodu aplikacja odmawia połączeń; nie przełącza ich na zwykłą sieć. Skrypt nie zmienia globalnego firewalla ani domyślnej trasy hosta. Zewnętrzni użytkownicy muszą wejść przez drugi tunel; w trybie lokalnym nie wystawia serwera na WAN. W środowiskach bez uprawnień do przestrzeni sieciowej działa tylko blokada na poziomie aplikacji, nie systemowa zapora.

Nie zapisuj w repozytorium plików VPN, adresów peerów, kluczy ani danych runtime. Użyj osobnego tokena fine-grained ograniczonego do tego jednego repozytorium. Przed produkcją zweryfikuj działanie obu tuneli oraz blokadę po odłączeniu każdego z nich na własnym hoście.

### Dodatkowe zabezpieczenia synchronizacji i Kill Switch

Monitor hosta odnawia zezwolenie nftables na ruch przez interfejs wyjściowy tylko po potwierdzeniu obu tuneli. Zezwolenie wygasa w jądrze po 12 sekundach od ostatniego odnowienia, również gdy monitor ulegnie awarii. Aplikacja zamyka śledzone połączenia TCP/UDP po utracie weryfikacji lub ręcznej pauzie. Na docelowym hoście należy ponownie uruchomić aktualny launcher (wersja polityki v2); starsze potwierdzenia nie są akceptowane.

Automatyczna synchronizacja nie zmienia plików wdrożeniowych i zabezpieczeń (m.in. serwer, konfiguracje, skrypty VPN, zależności, CI i wybrane moduły bezpieczeństwa) ani manifestów środowiska VM. Aktualizuj je wyłącznie przez sprawdzony commit i kontrolowane wdrożenie. Pozostałe pliki synchronizowane są po potwierdzeniu drzewa i sumy Git pobranego bloba. Konflikt zatrzymuje push; kopia zdalna trafia do lokalnego `data/github-conflicts/` jako plik tekstowy. Niekompletne drzewo, niepotwierdzony HEAD i niezgodne sumy powodują odmowę synchronizacji. Prywatne lokalne repozytorium Git ma katalog odrębny dla workspace, bez współdzielonego katalogu /tmp. Wykrywanie typowych formatów sekretów jest dodatkową ochroną, a nie pełnym skanerem wszystkich danych poufnych.

### Maksymalna ochrona backendu — bez zmian wyglądu GUI

- Wymagane jest uwierzytelnienie również na loopback. Na pierwszym uruchomieniu użyj istniejącego ekranu konfiguracji hasła z lokalnej konsoli albo ustaw losowy `SHADOW_ADMIN_TOKEN` na hoście. Jeżeli zapisany rekord hasła jest uszkodzony, odzyskuj dostęp przez token administratora, nie usuwaj automatycznie pliku.
- Główne dane sesji, hasło operatora i skarbiec są zapisywane atomowo z prawami 0600; dedykowane katalogi runtime mają prawa 0700. Uszkodzona pieczęć skarbca nie jest automatycznie zastępowana. Regularne kopie zapasowe i szyfrowanie dysku hosta pozostają odrębnymi wymaganiami.
- Webhooki wymagają rzeczywistego Double VPN i sekretu o minimum 32 znakach. GitHub podpisuje oryginalne bajty żądania; ponowienia tego samego podpisu są blokowane w pamięci na 24 godziny. Webhook nie dostaje pełnego stanu operatora.
- Wykonywanie dowolnych poleceń powłoki oraz testów/buildów uruchamianych przez AI wymaga Linux, potwierdzonej izolacji VPN i bubblewrap (`bwrap`). Proces działa bez sieci, bez sekretów środowiskowych i bez montowania prywatnych danych/Git. Edycje oraz wyniki builda w tym jednorazowym sandboxie nie zmieniają działającego wdrożenia. Do utrwalania zmian służą istniejące narzędzia projektu i zweryfikowany proces budowania na hoście/CI. Brak wsparcia przestrzeni nazw oznacza odmowę wykonania polecenia, a nie powrót do niesandboxowanej powłoki.
- Wdrożenie dostępne przez rzeczywisty tunel wymaga gotowego `dist` po `npm run build`; serwer Vite pozostaje wyłącznie rozwiązaniem lokalnym. Obowiązują limity połączeń, ramek, buforów WebSocket oraz rozmiaru żądań. Nie zmieniono komponentów interfejsu GUI.
- GitHub Actions korzysta z konkretnych commitów akcji zamiast ruchomych tagów. Skan typowych formatów sekretów w śledzonych plikach oraz audyt CVE są wykonywane w CI. Nie zastępuje to pełnego audytu historii Git ani hosta.


### Ścisła ochrona czatu i sesji operatora

- Każde poprawne logowanie zastępuje poprzednią sesję; poprzednie tokeny i połączenia WebSocket są unieważniane. Serwer dopuszcza jedną sesję i jedno aktywne gniazdo transmisji na tę sesję. Blokada nie znika po wygaśnięciu sesji.
- Sesja trwa maksymalnie 4 godziny, jest związana z adresem bezpośredniego klienta oraz User-Agent. Po zmianie adresu lub wygaśnięciu tokena należy zalogować się ponownie. Nadal obowiązuje istniejąca polityka Double VPN.
- Token administratora służy wyłącznie do uzyskania sesji. Klient API przekazuje aktualny token sesji w X-Shadow-Session; WebSocket wymaga protokołów shadow-session oraz shadow-token.<token>. Podpisane webhooki mają osobne uwierzytelnienie i nadal wymagają Double VPN.
- Rotacja kluczy nie przenosi starych gniazd do nowej sesji; klient wykonujący rotację otrzymuje nowy token w odpowiedzi HTTP i ponownie nawiązuje połączenie. Nie zapisuj tokenów w Git ani logach. Jeśli istnieje podejrzenie wycieku hasła lub SHADOW_ADMIN_TOKEN, wymień sekret na hoście i uruchom serwer ponownie.
- Serwer sam przypisuje tożsamość nadawcy; pola role, senderName, aiIdentity i podobne od klienta nie są akceptowane jako dane wysyłania czatu. Zmiany nie obejmują wyglądu GUI.

### Uczestnicy głównego czatu

Główny czat w trybie operatora dopuszcza dwa rozmówce AI: **Anastazja Mitek** (identyfikator techniczny linux_shadow_si_vm, Mitek_1) i **Butterfly_Effect Project** (lokalna, jawnie oznaczona symulacja TX⇄RX). Domyślnie wiadomości trafiają do Anastazji; przełącznik trybu lub @butterfly_effect wybiera Butterfly, a @anastazja wybiera Anastazję. Tożsamość przypisuje serwer, nie treść wiadomości, nick ani nagłówki klienta. Stare aliasy i wiadomości innych agentów są wykluczane z aktywnego czatu, natomiast uprawnione raporty systemowe i moduły bezpieczeństwa pozostają dostępne. Zmiana nazwy nie stanowi dowodu zdalnej dostępności maszyny VM.
