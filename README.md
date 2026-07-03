# Scoops

Rekonstrukcja gry **Scoops** (Nimblebit / eeenmachine, iOS 2.6.2) w czystym HTML5/JS.
Cała mechanika, stałe i grafika zostały wydobyte bezpośrednio z pliku IPA (analiza binarki ARM oraz dekodowanie grafik CgBI).

## Jak grać

- **iPhone / iPad:** przechyl urządzenie w lewo/prawo, aby przesuwać rożek (tak jak w oryginale).
- **Komputer:** strzałki ← →, klawisze A / D, albo mysz (przeciąganie).
- **Dotknij ekranu** = pauza.

Zasady: łap gałki lodów i układaj wieżę. Układanie tego samego smaku daje premię (mnożnik). Tęczowa gałka pasuje do każdego smaku. Unikaj warzyw - każde zabiera jedno z trzech żyć. Gałka z gwiazdkami oddaje utracone życie.

## Uruchomienie lokalne

Wystarczy otworzyć `index.html` w Safari (dwuklik w Finderze). Wszystkie zasoby (grafika, dźwięk) są wbudowane w `js/assets.js`, więc gra działa offline bez serwera.

## Publikacja na GitHub Pages

1. Wejdź w repozytorium na `github.com` do zakładki **Settings**.
2. W menu po lewej wybierz **Pages**.
3. W sekcji **Build and deployment**, pole **Source**, wybierz **Deploy from a branch**.
4. W polu **Branch** wybierz `main`, katalog `/ (root)`, i kliknij **Save**.
5. Odczekaj około minutę - na górze pojawi się adres `https://<twoja-nazwa>.github.io/Scoops/`.

## Struktura

- `index.html` - strona gry
- `js/game.js` - silnik gry
- `js/assets.js` - grafika i dźwięki (base64)
