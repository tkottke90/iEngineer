import{i as d,b as n}from"./lit-element-De-BZKnp.js";import{t as p,n as h,a as f}from"./theme-styles-8LjLTjjR.js";import{o as u}from"./if-defined-DT9AlIaG.js";import{F as b}from"./form-control-BXHqlGC4.js";var m=Object.defineProperty,y=Object.getOwnPropertyDescriptor,a=(e,t,s,l)=>{for(var i=l>1?void 0:l?y(t,s):t,r=e.length-1,c;r>=0;r--)(c=e[r])&&(i=(l?c(t,s,i):c(i))||i);return l&&i&&m(t,s,i),i};const v="rounded-theme border border-border bg-surface-alt px-3 py-2 [font:inherit] text-text placeholder:text-text-muted focus:outline focus:outline-2 focus:outline-brand-500 focus:outline-offset-1",k="accent-brand-500";let o=class extends b{constructor(){super(...arguments),this.type="text",this.value="",this.placeholder="",this.checked=!1,this.defaultValue="",this.defaultChecked=!1,this.onHostClick=e=>{var t;!this.isBox||this.isDisabled||e.composedPath()[0]!==this||(t=this.renderRoot.querySelector("input"))==null||t.click()}}get isBox(){return this.type==="checkbox"||this.type==="radio"}connectedCallback(){super.connectedCallback(),this.defaultValue=this.getAttribute("value")??"",this.defaultChecked=this.hasAttribute("checked"),this.addEventListener("click",this.onHostClick)}disconnectedCallback(){super.disconnectedCallback(),this.removeEventListener("click",this.onHostClick)}formValue(){return this.isBox?this.checked?this.value||"on":null:this.value}restoreDefault(){this.value=this.defaultValue,this.checked=this.defaultChecked}onBoxChange(e){this.checked=e.target.checked,this.type==="radio"&&this.checked&&this.name&&this.getRootNode().querySelectorAll('theme-input[type="radio"]').forEach(s=>{s!==this&&s.name===this.name&&(s.checked=!1)}),this.emitChange()}onTextInput(e){this.value=e.target.value}render(){return this.isBox?n`<input
        type=${this.type}
        .value=${this.value}
        .checked=${this.checked}
        ?disabled=${this.isDisabled}
        aria-label=${u(this.accessibleName)}
        @change=${this.onBoxChange}
        class=${k}
      />`:n`<input
      type=${this.type}
      .value=${this.value}
      placeholder=${this.placeholder}
      ?disabled=${this.isDisabled}
      aria-label=${u(this.accessibleName)}
      @input=${this.onTextInput}
      @change=${this.emitChange}
      class=${v}
    />`}};o.styles=[p,d`
      :host {
        display: inline-block;
        font-family: var(--font-sans);
      }
      :host([disabled]),
      :host([data-disabled]) {
        opacity: 0.5;
        pointer-events: none;
      }
    `];a([h({type:String,reflect:!0})],o.prototype,"type",2);a([h({type:String})],o.prototype,"value",2);a([h({type:String})],o.prototype,"placeholder",2);a([h({type:Boolean})],o.prototype,"checked",2);o=a([f("theme-input")],o);
