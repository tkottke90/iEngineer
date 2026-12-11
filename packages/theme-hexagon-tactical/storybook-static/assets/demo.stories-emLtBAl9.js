import{b as s,w as o}from"./lit-element-De-BZKnp.js";import"./theme-button-B-9Sbaxt.js";import"./theme-card-CkRiS0a3.js";import"./theme-input-Bcqd7DG1.js";import"./theme-textarea-D7yAGvF4.js";import"./theme-select-V9PsjqHs.js";import"./theme-heading-Kn3wr6QF.js";import"./theme-text-B9YUpD0q.js";import"./theme-link-DBzIfEU9.js";import"./theme-item-BpLSh5jl.js";import"./theme-field-C_X58sCP.js";import"./theme-detail-BbI9D2eD.js";import"./theme-blockquote-D7zMJowd.js";import"./theme-skeleton-heading-C8AQr_5K.js";import"./theme-skeleton-text-qt30bI2y.js";import"./theme-hex-board-BPLNiQjC.js";import"./theme-hex-socket-CxhGVK1m.js";import"./theme-chip-CJRX0jmc.js";import"./theme-toolbar-button-BMsK4b_C.js";import"./theme-transport-control-DKsb5OsK.js";import"./theme-counter-BKMDro5W.js";import"./theme-slots-DK6K3gBQ.js";import"./theme-styles-8LjLTjjR.js";import"./if-defined-DT9AlIaG.js";import"./form-control-BXHqlGC4.js";import"./panel-frame-DjE1mFKy.js";import"./static-LLyo9YOw.js";const t={arrow:o`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L4 11h5v3h6v-3h5z" fill="currentColor"/></svg>`,split:o`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21v-8M12 13L5 6M12 13l7-7M3 4h5M16 4h5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"/></svg>`,upload:o`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7 9l5-5 5 5M4 15v5h16v-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"/></svg>`,trash:o`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square"/></svg>`,play:o`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l12 8-12 8z" fill="currentColor"/></svg>`,stop:o`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" fill="currentColor"/></svg>`},r="display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center;",i="display: flex; flex-direction: column; gap: 1rem;",d="display: flex; flex-direction: column; gap: 1.25rem; margin-top: 2.5rem;",m=e=>`display: grid; grid-template-columns: ${e}; gap: 1.5rem;`,p="display: inline-flex; gap: 0.5rem; align-items: center; font-family: var(--font-sans); color: var(--color-text)";function x(e){const a=e.currentTarget.querySelector(".demo-result");a&&(a.textContent="Nothing submitted yet.")}function f(e){e.preventDefault();const a=e.currentTarget,h=[...new FormData(a)].map(([v,g])=>`${v}=${String(g)}`),n=a.querySelector(".demo-result");n&&(n.textContent=h.length?`Deployed: ${h.join(", ")}`:"Empty orders.")}const y=()=>s`
  <div style="max-width: 60rem; margin: 0 auto">
    <header style="display: flex; flex-direction: column; gap: 0.75rem; max-width: 40rem">
      <theme-text variant="caption">Hexagon Tactical · Web Components</theme-text>
      <theme-heading level="1">Node control panel</theme-heading>
      <theme-text
        >Seat tiles in the board, set their order, then run the program. Every panel on this page is
        a component from the package.</theme-text
      >
      <div style="${r} margin-top: 0.5rem">
        <theme-button label="Run program"></theme-button>
        <theme-button variant="secondary" label="Load preset"></theme-button>
        <theme-button variant="ghost" label="Skip tutorial"></theme-button>
        <theme-button label="Locked" disabled></theme-button>
      </div>
    </header>

    <section style=${d}>
      <theme-heading level="2">Program board</theme-heading>
      <div style=${m("auto 1fr")}>
        <theme-card heading="Board A-7">
          <theme-hex-board cols="3" rows="3.6" w="88">
            <theme-hex-socket q="0" r="0" step="3" aria-label="Lift, step 3">
              <theme-chip nub rotation="60">${t.arrow}</theme-chip>
            </theme-hex-socket>
            <theme-hex-socket q="0" r="2" step="1" aria-label="Grab, step 1">
              <theme-chip nub rotation="180">${t.arrow}</theme-chip>
            </theme-hex-socket>
            <theme-hex-socket q="1" r="0" step="4" aria-label="Split, step 4">
              <theme-chip variant="blue">${t.split}</theme-chip>
            </theme-hex-socket>
            <theme-hex-socket
              q="1"
              r="1"
              add
              selected
              aria-label="Add a tile here"
            ></theme-hex-socket>
            <theme-hex-socket q="1" r="2" empty aria-label="Empty socket"></theme-hex-socket>
            <theme-hex-socket q="2" r="0" aria-label="Counter C1, 40% charged">
              <theme-chip variant="charge" .charge=${.4}>C1</theme-chip>
            </theme-hex-socket>
            <theme-hex-socket q="2" r="2" step="2" aria-label="Rotate, step 2">
              <theme-chip variant="rust" nub rotation="300">${t.arrow}</theme-chip>
            </theme-hex-socket>
            <theme-hex-socket q="2" r="1" aria-label="Drive wheel">
              <theme-chip variant="wheel"></theme-chip>
            </theme-hex-socket>
          </theme-hex-board>
        </theme-card>

        <div style=${i}>
          <theme-container>
            <div style=${i}>
              <theme-heading level="3">Toolbar</theme-heading>
              <div style=${r}>
                <theme-toolbar-button material="toggle" pressed label="Program A"
                  >a</theme-toolbar-button
                >
                <theme-toolbar-button material="toggle" label="Program B">b</theme-toolbar-button>
                <theme-toolbar-button label="Program C">c</theme-toolbar-button>
                <theme-toolbar-button material="steel" label="Upload"
                  >${t.upload}</theme-toolbar-button
                >
                <theme-toolbar-button material="danger" label="Clear board"
                  >${t.trash}</theme-toolbar-button
                >
              </div>
              <theme-heading level="4">Transport</theme-heading>
              <div style=${r}>
                <theme-transport-control pressed label="Play">${t.play}</theme-transport-control>
                <theme-transport-control label="Stop">${t.stop}</theme-transport-control>
              </div>
            </div>
          </theme-container>

          <theme-container>
            <div style="${r} justify-content: space-between">
              <div style=${i}>
                <theme-text variant="caption">C1 charge</theme-text>
                <theme-slots total="6" on="4" label="C1 charge"></theme-slots>
                <theme-text variant="caption">C2 overload</theme-text>
                <theme-slots total="6" on="2" hot="3" label="C2 overload"></theme-slots>
              </div>
              <div style="display: flex; flex-direction: column; align-items: center; gap: 0.25rem">
                <theme-counter value="9" label="9 tiles left"></theme-counter>
                <theme-text variant="caption">Tiles left</theme-text>
              </div>
            </div>
          </theme-container>
        </div>
      </div>
    </section>

    <section style=${d}>
      <theme-heading level="2">Deploy squad</theme-heading>
      <div style=${m("repeat(auto-fit, minmax(20rem, 1fr))")}>
        <theme-container>
          <form style=${i} @submit=${f} @reset=${x}>
            <theme-field label="Callsign">
              <theme-input name="callsign" placeholder="Hex-01"></theme-input>
            </theme-field>
            <theme-field label="Operator email">
              <theme-input name="email" type="email" placeholder="ops@example.com"></theme-input>
            </theme-field>
            <div style=${m("1fr 1fr")}>
              <theme-field label="Squad">
                <theme-select name="squad">
                  <option>Vanguard</option>
                  <option selected>Recon</option>
                  <option>Support</option>
                </theme-select>
              </theme-field>
              <theme-field label="Units">
                <theme-input name="units" type="number" value="4"></theme-input>
              </theme-field>
            </div>
            <theme-field label="Access code">
              <theme-input name="code" type="password" placeholder="••••"></theme-input>
            </theme-field>
            <theme-field label="Orders">
              <theme-textarea name="orders" rows="3" placeholder="Hold the north ridge.">
              </theme-textarea>
            </theme-field>
            <theme-field label="Formation">
              <div style="display: flex; gap: 1.25rem">
                ${["Wedge","Line"].map(e=>s`<label style=${p}
                      ><theme-input
                        type="radio"
                        name="formation"
                        value=${e.toLowerCase()}
                        ?checked=${e==="Wedge"}
                      ></theme-input
                      >${e}</label
                    >`)}
              </div>
            </theme-field>
            <label style=${p}
              ><theme-input type="checkbox" name="silent" value="yes"></theme-input>Radio
              silence</label
            >
            <div style=${r}>
              <theme-button type="submit" label="Deploy"></theme-button>
              <theme-button type="reset" variant="secondary" label="Reset"></theme-button>
            </div>
            <theme-text variant="caption" class="demo-result" aria-live="polite"
              >Awaiting orders.</theme-text
            >
          </form>
        </theme-container>

        <div style=${i}>
          <theme-blockquote type="warning"
            >C2 is running hot. Clear a slot before the next cycle.</theme-blockquote
          >
          <theme-blockquote type="tip"
            >Every control here submits with the form and resets with it.</theme-blockquote
          >
          <theme-container as="ol">
            <theme-item>Seat a tile in an empty socket</theme-item>
            <theme-item>Number the run order</theme-item>
            <theme-item>Press play</theme-item>
          </theme-container>
          <theme-detail summary="How are sockets placed?">
            <theme-text
              >Each socket reads its column and row from the board, in axial hex coordinates. See
              the <theme-link href="#">package README</theme-link> for the attributes.</theme-text
            >
          </theme-detail>
          <!-- Skeletons sit on the page: their base colour matches a panel's fill. -->
          <div aria-hidden="true">
            <theme-skeleton-heading width="50%"></theme-skeleton-heading>
            <theme-skeleton-text></theme-skeleton-text>
            <theme-skeleton-text width="80%"></theme-skeleton-text>
          </div>
        </div>
      </div>
    </section>
  </div>
`,K={title:"Theme/Hexagon Tactical WC/Demo",excludeStories:["demoPage"],parameters:{intro:null,layout:"fullscreen"}},l={render:y};var c,u,b;l.parameters={...l.parameters,docs:{...(c=l.parameters)==null?void 0:c.docs,source:{originalSource:`{
  render: demoPage
}`,...(b=(u=l.parameters)==null?void 0:u.docs)==null?void 0:b.source}}};const J=["demoPage","Overview"];export{l as Overview,J as __namedExportsOrder,K as default,y as demoPage};
