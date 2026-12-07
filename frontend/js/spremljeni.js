const kontejner = document.getElementById('spremljeni');
const PRAZNA_PORUKA = 'Još nemaš spremljenih oglasa. Na pretrazi klikni ♡ Spremi uz oglas koji ti se sviđa.';

async function ucitajSpremljene() {
    try {
        const odgovor = await fetch('/api/spremljeni');
        if (odgovor.status === 401) {
            window.location.href = 'prijava.html';
            return;
        }
        if (!odgovor.ok) throw new Error('Greška pri dohvatu');

        const oglasi = await odgovor.json();
        if (oglasi.length === 0) {
            kontejner.textContent = PRAZNA_PORUKA;
            return;
        }
        prikaziOglase(oglasi, kontejner);
    } catch (err) {
        console.error(err);
        kontejner.textContent = 'Došlo je do greške pri učitavanju oglasa.';
    }
}

// Kad korisnik makne oglas iz spremljenih, kartica odmah nestaje
kontejner.addEventListener('spremanje', event => {
    if (event.detail.spremljen) return;
    event.target.closest('.kartica').remove();
    if (!kontejner.querySelector('.kartica')) {
        kontejner.textContent = PRAZNA_PORUKA;
    }
});

ucitajSpremljene();