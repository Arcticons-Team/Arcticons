import { shuffleArray, CopyAppfilter, debounce, downloadImage, downloadImageMulti } from '../../js/functions.js';
import { TABLE_COLUMNS_Requests as TABLE_COLUMNS, DOM, urls } from '../../js/const.js';
import { state } from '../../js/state/store.js';
import { updateTable, lazyLoadAndRender, showIconPreview, getrowMenu } from './ui/tableRenderer.js';
import { renderCategories, initCategoryUI, findCategory } from './ui/category.js';

function finalizeCategories() {
    const cats = [...state.allCategories];
    const pinned = cats.filter(c => c === 'App' || c === 'Game').sort();
    const rest = shuffleArray(cats.filter(c => !pinned.includes(c)));
    return new Set([...pinned, ...rest]);
}

async function initializeAppData() {
    try {
        // --- PHASE 1: Fast Load with Fallbacks ---
        // We wrap fetches in a catch-all to prevent one failure from stopping the site
        const fetchJson = (url) => fetch(url).then(res => res.ok ? res.json() : null).catch(() => null);

        const [jsonContent, appfilterJson, colorsJson] = await Promise.all([
            fetchJson('/assets/requests.json'),
            fetchJson('/assets/combined_appfilter.json'),
            fetchJson('/assets/image_color_counts.json')
        ]);
        // Critical Data Check: If requests.json is missing, we can't do anything.
        if (!jsonContent) {
            console.error("Critical error: requests.json not found.");
            notifyMessage("Failed to load request data. Please refresh.");
            return;
        }
        processRequests(jsonContent);
        if (appfilterJson) {
            processAppfilter(appfilterJson);
        } else {
            console.warn("appfilter.json missing: showing all entries without filtering.");
        }
        state.allCategories = finalizeCategories();
        recomputeView();
        renderCategories();
        if (colorsJson) {
            const colorWorker = new Worker('./js/worker/colorworker.js');
            colorWorker.postMessage({
                allEntries: state.all,
                colorData: colorsJson
            });
            colorWorker.onmessage = function (e) {
                state.all = e.data;
                colorWorker.terminate();
            };
        }
        setTimeout(() => initEventListeners(), 0);
    } catch (error) {
        console.error("Initialization error:", error);
    }
}

initializeAppData();
initCategoryUI(recomputeView);

function processRequests(jsonResponse) {
    const latestDate = new Date(jsonResponse.stats.lastUpdate * 1000);
    DOM.dateHeader.innerText = latestDate.toLocaleString(undefined, {
        day: 'numeric', year: 'numeric', month: 'long'
    });
    jsonResponse.categories.forEach(c => state.allCategories.add(c));
    state.all = jsonResponse.entries;
    updateHeaderText(`${jsonResponse.stats.totalCount} requested apps`);
}

function processAppfilter(appfilterData) {
    if (!appfilterData || !appfilterData.components) return;

    if (appfilterData.drawables) {
        appfilterData.drawables.forEach(d => state.drawableSet.add(d));
    }
    const existingComponents = new Set(appfilterData.components);
    state.all = state.all.filter(entry => !existingComponents.has(entry.componentInfo));
    updateHeaderText(`${state.all.length} requested apps`);
}

function updateSortMarkers() {
    DOM.sortableHeaders.forEach((th, index) => {
        th.classList.remove('asc', 'desc');

        if (index === state.ui.sort.column) {
            th.classList.add(state.ui.sort.direction);
        }
    });
}

// Update header text
function updateHeaderText(newHeader) {
    DOM.header.innerText = newHeader;
}

// Search function
const filterAppEntries = debounce(() => {
    state.ui.search = DOM.searchInput.value;
    state.ui.reverse = DOM.reverseSwitch.checked;
    state.ui.regexFlags =
        (DOM.caseInsensitive.checked ? 'i' : '') +
        (DOM.caseUnicode.checked ? 'u' : '');

    recomputeView();
}, 200);

function showInfo() {
    DOM.infoText.classList.toggle("show");
}
window.showInfo = showInfo;

function notifyMessage(message) {
    DOM.searchNotification.innerText = message;
    DOM.searchNotification.style.display = 'block';
    // Hide the notification after a few seconds
    setTimeout(() => {
        DOM.searchNotification.style.display = 'none';
    }, 5000);
}

// Sort table function with optional sortingDirection parameter
function sortTable(columnIndex) {
    state.ui.sort.column = columnIndex;
    state.ui.sort.direction = DOM.sortableHeaders[columnIndex].classList.contains('asc') ? 'desc' : 'asc';
    recomputeView();
}

function bindPress(element, onClick, onLong) {
    let timer;
    let long = false;
    const start = (e) => {
        if (e.type === "mousedown" && e.button !== 0) return;
        long = false;
        element.classList.add("longpress");
        timer = setTimeout(() => { onLong(); long = true; }, 300);
    };
    const end = (e) => {
        clearTimeout(timer);
        element.classList.remove("longpress");
        if (!long && e.type === "click") onClick();
    };
    element.addEventListener("mousedown", start);
    element.addEventListener("touchstart", start, { passive: true });
    ["mouseup", "mouseleave", "touchend", "click"].forEach(ev => element.addEventListener(ev, end));
}

function updateUIState(state) {
    DOM.clearCategoryBtn.style.display =
        state.ui.categories.size ? 'flex' : 'none';

    DOM.randomResetButton.style.display =
        state.ui.random.active ? "flex" : "none";

    DOM.matchingDrawableColumn.style.display =
        state.ui.showMatchingDrawables ? 'table-cell' : 'none';
}


let computeWorker;

function recomputeView() {

    if (computeWorker) computeWorker.terminate();

    computeWorker = new Worker('./js/worker/worker.js', { type: 'module' });

    computeWorker.postMessage({
        data: state.all,
        state: state,
        TABLE_COLUMNS: TABLE_COLUMNS
    });

    computeWorker.onmessage = function (event) {
        const filteredData = event.data;
        state.view = filteredData;
        updateTable(filteredData);
        updateSortMarkers();
        computeWorker = null;
        updateUIState(state);
    };
}

// Suggest existing Arcticons drawables while typing a new drawable name
function initRenameSuggestions() {
    const input = document.getElementById('drawableName-input');
    const list = document.getElementById('drawable-suggestions');
    const iconBase = 'https://raw.githubusercontent.com/Arcticons-Team/Arcticons/refs/heads/main/icons/white/';
    const maxResults = 12;
    let active = -1; // highlighted suggestion, -1 for none

    const options = () => list.querySelectorAll('.drawable-suggestion');

    // Highlight a suggestion and put its name in the input. Wraps at both ends.
    const select = (index) => {
        const items = options();
        active = (index + items.length) % items.length;
        items.forEach((item, i) => item.classList.toggle('selected', i === active));
        input.value = items[active].title;
        items[active].scrollIntoView({ block: 'nearest' });
    };

    // Lower is better: exact, starts with, starts a word, contains
    const rank = (name, query) => {
        if (name === query) return 0;
        if (name.startsWith(query)) return 1;
        if (name.includes(`_${query}`)) return 2;
        return name.includes(query) ? 3 : -1;
    };

    const createSuggestion = (name) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'drawable-suggestion';
        button.title = name;
        button.tabIndex = -1; // focus stays in the input

        const img = document.createElement('img');
        img.src = `${iconBase}${encodeURIComponent(name)}.svg`;
        img.alt = '';
        img.onerror = () => { img.style.visibility = 'hidden'; }; // keep the name selectable

        const label = document.createElement('span');
        label.textContent = name;

        button.append(img, label);
        button.addEventListener('click', () => {
            select([...options()].indexOf(button));
            input.focus();
        });
        // Double click does what Enter does
        button.addEventListener('dblclick', () => {
            select([...options()].indexOf(button));
            DOM.renameBtn.click();
        });
        return button;
    };

    input.addEventListener('keydown', (event) => {
        const count = options().length;
        if (['Tab', 'ArrowUp', 'ArrowDown'].includes(event.key) && count) {
            event.preventDefault();
            const up = event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey);
            if (active === -1) select(up ? count - 1 : 0);
            else select(active + (up ? -1 : 1));
        } else if (event.key === 'Enter' && input.value.trim()) {
            event.preventDefault();
            DOM.renameBtn.click();
        }
    });

    // Focus the input however the popup was opened, and reset it however it was closed
    new MutationObserver(() => {
        if (DOM.renameOverlay.classList.contains('show')) {
            // Wait a moment so the popup is visible enough to take focus
            setTimeout(() => input.focus(), 50);
            return;
        }
        // Don't leave focus in the hidden popup, so Enter can open it again
        if (DOM.renameOverlay.contains(document.activeElement)) document.activeElement.blur();
        input.value = '';
        list.replaceChildren();
        active = -1;
    }).observe(DOM.renameOverlay, { attributes: true, attributeFilter: ['class'] });

    // Not debounced, so Tab never cycles through results for older text
    input.addEventListener('input', () => {
        active = -1;
        const query = input.value.trim().toLowerCase().replace(/[\s-]+/g, '_');
        const showMessage = (text) => {
            const message = document.createElement('p');
            message.className = 'drawable-suggestions-message';
            message.textContent = text;
            list.replaceChildren(message);
        };
        if (query && !state.drawableSet.size) {
            showMessage('Icon list not loaded');
            return;
        }
        const matches = query
            ? [...state.drawableSet]
                .map(name => ({ name, score: rank(name, query) }))
                .filter(match => match.score !== -1)
                .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
                .slice(0, maxResults)
            : [];
        if (query && !matches.length) {
            showMessage('No matching icons');
            return;
        }
        list.replaceChildren(...matches.map(match => createSuggestion(match.name)));
    });
}

function initEventListeners() {
    initRenameSuggestions();

    // Enter opens the rename popup while rows are selected
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.repeat || event.defaultPrevented) return;
        if (!state.selectedRows.size || document.querySelector('.popup.show')) return;
        // Leave Enter alone on inputs, buttons, links and menus
        if (event.target.closest('input, textarea, select, button, a, summary, [tabindex], [popover]')) return;

        event.preventDefault();
        DOM.renameOverlay.classList.add('show');
    });
    const debouncedFindCategory = debounce(findCategory, 300);
    DOM.searchInputCategory.addEventListener('input', debouncedFindCategory);

    DOM.matchingNumberInput.addEventListener('input', () => {
        const value = parseInt(DOM.matchingNumberInput.value, 10);
        state.ui.matchingNameThreshold = isNaN(value) || value < 1 ? 1 : value;
        if (state.ui.showMatchingNames) recomputeView();
    });

    bindPress(DOM.copySelectedBtn,
        () => DOM.renameOverlay.classList.add("show"),
        () => CopyAppfilter(null, false)
    );

    DOM.downloadSelectedBtn.addEventListener(
        "click",
        function () {
            downloadImageMulti();
        }
    );

    DOM.regexSearchSettingsBtn.addEventListener(
        "click",
        function () {
            DOM.regexPopup.classList.add("show");
        }
    );
    DOM.closeRegexSettingsBtn.addEventListener(
        "click",
        function () {
            DOM.regexPopup.classList.remove(
                "show"
            );
        }
    );

    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" || e.key === "Esc") {
            // In the search box, Esc clears the query
            if (document.activeElement === DOM.searchInput && DOM.searchInput.value
                && !document.querySelector('.popup.show')) {
                DOM.searchInput.value = '';
                DOM.searchInput.dispatchEvent(new Event('input')); 
                return;
            }
            // With a popup or row menu open, Esc only closes that
            if (!document.querySelector('.popup.show, #rowMenu:popover-open')) {
                state.selectedRows.clear();
                selectionAnchor = null;
                DOM.tableBody.querySelectorAll('.row-glow').forEach(tr => tr.classList.remove('row-glow'));
                DOM.floatingBtnContainer.classList.remove("active");
            }
            if (DOM.regexPopup.classList.contains("show")) {
                DOM.regexPopup.classList.remove("show");
            }
            if (DOM.renameOverlay.classList.contains("show")) {
                DOM.renameOverlay.classList.remove("show");
            }
            if (DOM.imagePreviewOverlay.classList.contains("show")){
                DOM.imagePreviewOverlay.classList.remove("show");
            }
        }
    });
    window.addEventListener(
        "click",
        function (event) {
            if (event.target.classList.contains('popup')) {
                event.target.classList.remove("show");
            }
        }
    );
    DOM.closePreview.addEventListener('click', function () {DOM.imagePreviewOverlay.classList.remove('show')});
    DOM.requeststhead.addEventListener('click', (event) => {
        // Find the closest parent <th> element (the target header)
        const header = event.target.closest('th');

        // 1. Check if a header was clicked and if it is sortable
        if (header && header.classList.contains('sortable-header')) {
            // 2. Efficiently get the logical column index from the data attribute
            const columnIndex = header.dataset.sortIndex;

            // 3. Ensure the index is valid before proceeding
            if (columnIndex !== undefined) {
                // Pass the extracted logical index (as a number) to sortTable
                sortTable(parseInt(columnIndex, 10));
            }
        }
    });

    DOM.matchingNameBtn.addEventListener('click', (e) => {
        console.log(e.target)
        if (e.target.closest('#matching-number-input')) return;
        state.ui.showMatchingNames = !state.ui.showMatchingNames;
        if (state.ui.showMatchingNames) {
            state.ui.sort.direction = 'asc';
            state.ui.sort.column = 1;
        }
        DOM.matchingNameBtn.classList.toggle("active", state.ui.showMatchingNames);
        DOM.matchingNameBtnTxt.innerText = state.ui.showMatchingNames ? "Show all" : "Matching names";
        recomputeView();
    });

    DOM.regexSwitch.addEventListener('click', () => {
        state.ui.regex = state.ui.regex ? false : true;
        DOM.regexSwitch.classList.toggle("active", state.ui.regex);
        filterAppEntries()
    });
    DOM.closePopupBtn.addEventListener('click', filterAppEntries);
    DOM.searchInput.addEventListener('input', filterAppEntries);
    DOM.categoryModeBtn.addEventListener('click', () => {
        const one = state.ui.categoryMode === 'all';
        state.ui.categoryMode = one ? 'one' : 'all';

        DOM.categoryModeBtn.innerText = one
            ? "Match one category"
            : "Match all categories";

        DOM.categoryModeBtn.classList.toggle("active-toggle", one);
        recomputeView();
    });

    const observer = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting) {
            lazyLoadAndRender(); // Load next batch
        }
    }, {
        root: DOM.requestsTableContainer,
        rootMargin: '200px', // Start loading 200px before reaching the bottom
        threshold: 0.1
    });

    observer.observe(DOM.sentinel);

    // Add an event listener to the button
    DOM.updatableButton.addEventListener("click", function () {
        // Define the URL to redirect to
        const updatableURL = `/dashboard/updatable`;
        // Redirect to the specified URL
        window.location.href = updatableURL;
    });
    DOM.randomButton.addEventListener("click", function () {
        state.ui.random.active = true;
        state.ui.random.count = parseInt(DOM.randomNumberInput.value, 10);
        if (isNaN(state.ui.random.count) || state.ui.random.count <= 0) {
            notifyMessage("Please enter a valid positive number for random selection.");
            return;
        }
        recomputeView();
    });
    DOM.randomResetButton.addEventListener("click", function () {
        state.ui.random.active = false;
        recomputeView();
    });
    DOM.randomNumberInput.addEventListener("keypress", function (event) {
        // If the user presses the "Enter" key on the keyboard
        if (event.key === "Enter") {
            // Cancel the default action, if needed
            event.preventDefault();
            // Trigger the button element with a click
            DOM.randomButton.click();
        }
    });

    DOM.matchingDrawablesBtn.addEventListener('click', (e) => {
        state.ui.showMatchingDrawables = !state.ui.showMatchingDrawables;
        DOM.matchingDrawablesBtnTxt.innerText = state.ui.showMatchingDrawables ? "Show all" : "Matching drawables";
        DOM.matchingDrawablesBtn.classList.toggle("active", state.ui.showMatchingDrawables);
        DOM.matchingDrawableColumn.classList.toggle("active", state.ui.showMatchingDrawables);
        state.copy.appfilterName = false;
        recomputeView();
    });

    DOM.renameBtn.addEventListener('click', () => {
        CopyAppfilter(null, true);
        DOM.renameOverlay.classList.remove("show")
        DOM.floatingBtnContainer.classList.toggle("active", state.selectedRows.size)
    });
    DOM.keepBtn.addEventListener('click', () => {
        CopyAppfilter(null, false);
        DOM.renameOverlay.classList.remove("show")
        DOM.floatingBtnContainer.classList.toggle("active", state.selectedRows.size)
    });

    // Row where a Shift+click range starts. Stored as componentInfo, not an index,
    // so it still points at the same app after sorting or filtering.
    let selectionAnchor = null;

    // Click and drag over rows to select them
    const drag = { active: false, startIndex: -1, startInfo: null, base: null, select: true, lastIndex: -1, y: 0, frame: 0 };
    let suppressClick = false;

    const dragGeometry = () => {
        const rect = DOM.requestsTableContainer.getBoundingClientRect();
        const headerHeight = document.getElementById('requests-table-head')?.offsetHeight || 0;
        return { rect, top: rect.top + headerHeight };
    };

    // The table row under the pointer. The pointer is kept inside the visible rows,
    // so dragging above or below the table still reaches the first or last visible row.
    const dragRow = () => {
        const { rect, top } = dragGeometry();
        const y = Math.min(Math.max(drag.y, top + 1), rect.bottom - 1);
        const row = document.elementFromPoint(rect.left + rect.width / 2, y)?.closest('tr');
        return row && DOM.tableBody.contains(row) ? row : null;
    };

    // Rows between the start row and this one, on top of what was selected before the drag
    const applyDragRange = (index) => {
        if (index === drag.lastIndex) return;
        drag.lastIndex = index;
        const from = Math.min(drag.startIndex, index);
        const to = Math.max(drag.startIndex, index);

        state.selectedRows.clear();
        drag.base.forEach(info => state.selectedRows.add(info));
        state.view.slice(from, to + 1).forEach(item => {
            drag.select ? state.selectedRows.add(item.componentInfo) : state.selectedRows.delete(item.componentInfo);
        });

        DOM.tableBody.querySelectorAll('tr').forEach(tr => {
            tr.classList.toggle('row-glow', state.selectedRows.has(tr.dataset.componentInfo));
        });
        DOM.floatingBtnContainer.classList.toggle("active", state.selectedRows.size > 0);
    };

    const updateDragFromPointer = () => {
        const row = dragRow();
        if (row) applyDragRange(parseInt(row.dataset.index, 10));
    };

    // Scroll the table while the pointer is held near its top or bottom edge
    const autoScroll = () => {
        const { rect, top } = dragGeometry();
        const edge = 48;
        let speed = 0;
        if (drag.y < top + edge) speed = -Math.min(1, (top + edge - drag.y) / edge) * 20;
        else if (drag.y > rect.bottom - edge) speed = Math.min(1, (drag.y - (rect.bottom - edge)) / edge) * 20;

        if (speed) {
            DOM.requestsTableContainer.scrollTop += speed;
            updateDragFromPointer();
        }
        drag.frame = requestAnimationFrame(autoScroll);
    };

    const onDragMove = (event) => {
        if (!(event.buttons & 1)) return endDrag(); // button released outside the window
        drag.y = event.clientY;

        if (!drag.active) {
            // Only a drag once the pointer leaves the row it started on
            const row = dragRow();
            if (!row || parseInt(row.dataset.index, 10) === drag.startIndex) return;
            drag.active = true;
            window.getSelection().removeAllRanges();
            document.body.style.userSelect = 'none'; // no text highlighting while dragging
            drag.frame = requestAnimationFrame(autoScroll);
        }
        updateDragFromPointer();
    };

    function endDrag() {
        document.removeEventListener('mousemove', onDragMove);
        document.removeEventListener('mouseup', endDrag);
        cancelAnimationFrame(drag.frame);
        if (!drag.active) return;

        drag.active = false;
        document.body.style.userSelect = '';
        selectionAnchor = drag.startInfo; // Shift+click can continue from here
        // The browser still sends a click after the drag, which must not toggle a row
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 0);
    }

    DOM.tableBody.addEventListener('mousedown', (event) => {
        // Stop Shift+click from highlighting the text between rows
        if (event.shiftKey) {
            event.preventDefault();
            return;
        }
        // Start from the row itself, not its buttons or icons
        if (event.button !== 0 || event.target.closest('img, a, button, input')) return;
        const row = event.target.closest('tr');
        if (!row) return;

        drag.active = false;
        drag.startIndex = parseInt(row.dataset.index, 10);
        drag.startInfo = row.dataset.componentInfo;
        drag.base = new Set(state.selectedRows);
        drag.select = !drag.base.has(drag.startInfo); // like a click: the start row decides
        drag.lastIndex = -1;
        drag.y = event.clientY;
        document.addEventListener('mousemove', onDragMove);
        document.addEventListener('mouseup', endDrag);
    });

    DOM.tableBody.addEventListener('click', (event) => {
        if (!suppressClick) return;
        event.stopImmediatePropagation();
        event.preventDefault();
    }, true);

    DOM.tableBody.addEventListener('click', (event) => {
        const target = event.target;
        const row = target.closest('tr');
        if (!row) return;

        const index = parseInt(row.dataset.index);
        const pkg = row.dataset.pkg;
        const componentInfo = row.dataset.componentInfo;
        const entry = state.view[index];

        // 1. Handle Button
        if (target.closest('img.btn-small')) {
            switch (target.dataset.type) {
                case "copy":
                    CopyAppfilter(index, false);
                    break;
                case "download":
                    downloadImage(target.dataset.downloadpath, target.dataset.drawable)
                    break;
                case "play":
                    window.open(`${urls.playStore}${pkg}`);
                    break;
                case "more":
                    const rowMenu = document.getElementById('rowMenu');
                    rowMenu.innerHTML = getrowMenu(pkg);
                    const w = 255, h = 215;
                    let x = event.clientX + 2, y = event.clientY + 2;
                    if (x + w > window.innerWidth) x -= (w + 4);
                    if (y + h > window.innerHeight) y -= (h + 4);

                    rowMenu.style.left = `${x}px`;
                    rowMenu.style.top = `${y}px`;
                    rowMenu.style.transformOrigin = "top left";
                    rowMenu.showPopover();
                    rowMenu.addEventListener("toggle", (e) => {
                        if (e.newState === "closed") {
                            // Wait for CSS transition
                            setTimeout(() => rowMenu.innerHTML = "", 200);
                        }
                    });
                    const firstItem = rowMenu.querySelector('.btn-container')
                    firstItem.focus(); //todo focus on first item
                    break;
                default:
                    console.log("unknown Action:", target.dataset.type)
            }
            return;
        }
        //Handle Image Preview Popup
        const previewLink = target.closest('.icon-preview');
        if (previewLink) {
            event.preventDefault();
            const col = previewLink.dataset.column;
            const path = col === "AppIcon" ? `/extracted_png/${entry.drawable}.webp` : `https://raw.githubusercontent.com/Arcticons-Team/Arcticons/refs/heads/main/icons/white/${entry.Arcticon}.svg`;
            showIconPreview(path, entry.appName, col);
            return;
        }
        // Handle Row Selection (Needs to come last)
        // The clicked row decides whether we select or deselect
        const select = !state.selectedRows.has(componentInfo);
        const anchorIndex = event.shiftKey
            ? state.view.findIndex(item => item.componentInfo === selectionAnchor)
            : -1;

        // No Shift, or no visible anchor: the range is just the clicked row
        const from = anchorIndex === -1 ? index : Math.min(anchorIndex, index);
        const to = anchorIndex === -1 ? index : Math.max(anchorIndex, index);

        state.view.slice(from, to + 1).forEach(item => {
            select ? state.selectedRows.add(item.componentInfo) : state.selectedRows.delete(item.componentInfo);
        });

        // Update the highlight on the rows already in the table
        DOM.tableBody.querySelectorAll('tr').forEach(tr => {
            const i = parseInt(tr.dataset.index, 10);
            if (i >= from && i <= to) tr.classList.toggle('row-glow', select);
        });

        selectionAnchor = componentInfo;
        DOM.floatingBtnContainer.classList.toggle("active", state.selectedRows.size > 0);
    });
}