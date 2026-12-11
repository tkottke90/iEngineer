import{i as c,b as u}from"./lit-element-De-BZKnp.js";import{t as h,n as d,a as p}from"./theme-styles-8LjLTjjR.js";import{r as b,F as v}from"./form-control-BXHqlGC4.js";import{o as f}from"./if-defined-DT9AlIaG.js";var m=Object.defineProperty,y=Object.getOwnPropertyDescriptor,n=(e,t,i,a)=>{for(var s=a>1?void 0:a?y(t,i):t,r=e.length-1,l;r>=0;r--)(l=e[r])&&(s=(a?l(t,i,s):l(s))||s);return a&&s&&m(t,i,s),s};let o=class extends v{constructor(){super(...arguments),this.value="",this.options=[]}connectedCallback(){super.connectedCallback(),this.readOptions(),this.observer=new MutationObserver(()=>this.readOptions()),this.observer.observe(this,{childList:!0,subtree:!0,attributes:!0,characterData:!0})}disconnectedCallback(){var e;super.disconnectedCallback(),(e=this.observer)==null||e.disconnect()}readOptions(){var e;this.options=[...this.querySelectorAll("option")].map(t=>{var i;return{value:t.value,label:((i=t.textContent)==null?void 0:i.trim())??"",selected:t.hasAttribute("selected"),disabled:t.disabled}}),this.options.some(t=>t.value===this.value)||(this.value=((e=this.options.find(t=>t.selected)??this.options[0])==null?void 0:e.value)??"")}onChange(e){this.value=e.target.value,this.emitChange()}formValue(){return this.value}restoreDefault(){this.value="",this.readOptions()}render(){return u`<select
      ?disabled=${this.isDisabled}
      aria-label=${f(this.accessibleName)}
      class="rounded-theme border border-border bg-surface-alt px-3 py-2 [font:inherit] text-text focus:outline focus:outline-2 focus:outline-brand-500 focus:outline-offset-1"
      @change=${this.onChange}
    >
      ${this.options.map(e=>u`<option value=${e.value} ?disabled=${e.disabled} ?selected=${e.value===this.value}>
            ${e.label}
          </option>`)}
    </select>`}};o.styles=[h,c`
      :host {
        display: inline-block;
        font-family: var(--font-sans);
      }
      :host([disabled]),
      :host([data-disabled]) {
        opacity: 0.5;
        pointer-events: none;
      }
    `];n([d({type:String})],o.prototype,"value",2);n([b()],o.prototype,"options",2);o=n([p("theme-select")],o);
