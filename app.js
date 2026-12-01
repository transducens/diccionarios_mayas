const languageSelect = document.getElementById('languageSelect');
const directionSelect = document.getElementById('directionSelect');
const wordInput = document.getElementById('wordInput');
const searchBtn = document.getElementById('searchBtn');
const resultBox = document.getElementById('resultBox');
const errorBox = document.getElementById('errorMessage');

// Cache downloaded index files in memory during the session
const indexCache = {};

searchBtn.addEventListener('click', lookupWord);
wordInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') lookupWord();
});

directionSelect.addEventListener('change', () => {
    const isSpanish = directionSelect.value === 'es-maya';
    wordInput.placeholder = isSpanish
        ? 'Escriba una palabra en español (ej. Padre, casa)...'
        : 'Escriba una palabra en lengua maya (ej. Tata\'aj)...';
});

/**
 * Normalizes Mayan and Spanish text for lookup:
 * - Converts straight/curly apostrophes to U+02BC (ʼ MODIFIER LETTER APOSTROPHE)
 * - Strips diacritical accents and parenthetical notes
 */
function normalizeText(text) {
    if (!text) return '';
    return text
        .toLowerCase()
        .trim()
        .replace(/['’‘`´]/g, '\u02bc') // Convert apostrophe variants to U+02BC (ʼ)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s*\(.*?\)\s*/g, '');
}

async function fetchJsonCached(path) {
    if (indexCache[path]) {
        return indexCache[path];
    }
    const res = await fetch(path);
    if (!res.ok) throw new Error(`No se pudo cargar: ${path}`);
    const data = await res.json();
    indexCache[path] = data;
    return data;
}

/**
 * Matches a query against a normalized whole-word boundary or substring in example sentences.
 */
function matchesExampleSentence(normalizedSentence, cleanQuery) {
    if (!normalizedSentence) return false;
    // Prefer whole-word match first, fall back to substring for longer queries
    const escaped = cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const wordBoundaryRegex = new RegExp(`(^|[\\s.,;:!?¿¡"'()])${escaped}($|[\\s.,;:!?¿¡"'()])`);
    if (wordBoundaryRegex.test(normalizedSentence)) return true;
    return cleanQuery.length >= 4 && normalizedSentence.includes(cleanQuery);
}

async function lookupWord() {
    const language = languageSelect.value;
    const direction = directionSelect.value;
    const userInput = wordInput.value;

    resultBox.innerHTML = '';
    resultBox.classList.add('hidden');
    errorBox.classList.add('hidden');

    if (!userInput.trim()) {
        showError('Por favor, ingrese una palabra.');
        return;
    }

    const cleanUserInput = normalizeText(userInput);
    if (!cleanUserInput) {
        showError('Por favor, ingrese caracteres válidos.');
        return;
    }

    const primarySuffix = direction === 'es-maya' ? '_es_index.json' : '_index.json';
    const exampleSuffix = direction === 'es-maya' ? '_es_examples_index.json' : '_examples_index.json';

    try {
        const primaryIndex = await fetchJsonCached(`diccionarios/${language}${primarySuffix}`);

        const seenUuids = new Set();
        const exact = [];
        const prefix = [];
        const substring = [];

        // 1. Search headwords / definitions
        for (const item of primaryIndex) {
            if (seenUuids.has(item.uuid)) continue;
            const cleanWord = normalizeText(item.word);

            if (cleanWord === cleanUserInput) {
                exact.push({ uuid: item.uuid, fromExample: false });
                seenUuids.add(item.uuid);
            } else if (cleanWord.startsWith(cleanUserInput)) {
                prefix.push({ uuid: item.uuid, fromExample: false });
                seenUuids.add(item.uuid);
            } else if (cleanWord.includes(cleanUserInput)) {
                substring.push({ uuid: item.uuid, fromExample: false });
                seenUuids.add(item.uuid);
            }
        }

        let topMatches = [...exact, ...prefix, ...substring].slice(0, 5);

        // 2. Fallback: search example sentences if fewer than 5 primary matches exist
        if (topMatches.length < 5) {
            try {
                const examplesIndex = await fetchJsonCached(`diccionarios/${language}${exampleSuffix}`);
                const remainingSlots = 5 - topMatches.length;
                const exampleMatches = [];

                for (const exItem of examplesIndex) {
                    if (seenUuids.has(exItem.uuid)) continue;
                    const cleanSentence = normalizeText(exItem.text);

                    if (matchesExampleSentence(cleanSentence, cleanUserInput)) {
                        exampleMatches.push({ uuid: exItem.uuid, fromExample: true });
                        seenUuids.add(exItem.uuid);
                        if (exampleMatches.length >= remainingSlots) break;
                    }
                }

                topMatches = [...topMatches, ...exampleMatches];
            } catch (exErr) {
                // If an examples index file doesn't exist for a language, continue with primary matches
                console.warn('Índice de ejemplos no disponible:', exErr);
            }
        }

        if (topMatches.length === 0) {
            showError(`No se encontraron resultados para "${userInput}".`);
            return;
        }

        // 3. Fetch full entry files in parallel
        const fullEntries = await Promise.all(
            topMatches.map(async (match) => {
                const res = await fetch(`diccionarios/${language}_entries/${match.uuid}.json`);
                if (!res.ok) throw new Error(`No se pudo cargar la entrada: ${match.uuid}`);
                const entryData = await res.json();
                return { entry: entryData, fromExample: match.fromExample };
            })
        );

        fullEntries.forEach(({ entry, fromExample }) => {
            displayResultCard(entry, resultBox, fromExample);
        });
        resultBox.classList.remove('hidden');
    } catch (err) {
        console.error(err);
        showError('Ocurrió un error al buscar la palabra o cargar los fragmentos.');
    }
}

function displayResultCard(entry, container, fromExample = false) {
    const card = document.createElement('div');
    card.className = 'result-card';

    const matchBadgeHTML = fromExample
        ? `<span class="example-match-badge">Coincidencia en ejemplo</span>`
        : '';

    let examplesHTML = '';
    if (entry.examples && entry.examples.length > 0) {
        examplesHTML = `
            <h3>Ejemplos:</h3>
            <ul class="examples-list">
                ${entry.examples.map(ex => `
                    <li>
                        <p class="ex-maya"><strong>${ex.example_maya}</strong></p>
                        <p class="ex-spa"><em>${ex.example_spa}</em></p>
                    </li>
                `).join('')}
            </ul>
        `;
    } else {
        examplesHTML = `<p class="no-examples">No hay ejemplos disponibles para esta palabra.</p>`;
    }

    card.innerHTML = `
        <div class="result-card-header">
            <h2 class="result-word">${entry.entryWord}</h2>
            ${matchBadgeHTML}
        </div>
        <p class="result-definition">${entry.definition}</p>
        ${entry.additional_text ? `<p class="notes"><strong>Notas:</strong> ${entry.additional_text}</p>` : ''}
        <div class="examples-section">${examplesHTML}</div>
    `;

    container.appendChild(card);
}

function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
}