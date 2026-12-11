import{i as h,b as p}from"./lit-element-De-BZKnp.js";import{t as c,n as u,a as d}from"./theme-styles-8LjLTjjR.js";import{o as f}from"./if-defined-DT9AlIaG.js";import{F as m}from"./form-control-BXHqlGC4.js";var b=Object.defineProperty,v=Object.getOwnPropertyDescriptor,o=(r,a,l,s)=>{for(var e=s>1?void 0:s?v(a,l):a,i=r.length-1,n;i>=0;i--)(n=r[i])&&(e=(s?n(a,l,e):n(e))||e);return s&&e&&b(a,l,e),e};let t=class extends m{constructor(){super(...arguments),this.rows=4,this.value="",this.placeholder="",this.defaultValue=""}connectedCallback(){super.connectedCallback(),this.defaultValue=this.getAttribute("value")??""}formValue(){return this.value}restoreDefault(){this.value=this.defaultValue}onInput(r){this.value=r.target.value}render(){return p`<textarea
      rows=${this.rows}
      .value=${this.value}
      placeholder=${this.placeholder}
      ?disabled=${this.isDisabled}
      aria-label=${f(this.accessibleName)}
      @input=${this.onInput}
      @change=${this.emitChange}
      class="rounded-theme border border-border bg-surface-alt px-3 py-2 [font:inherit] text-text placeholder:text-text-muted focus:outline focus:outline-2 focus:outline-brand-500 focus:outline-offset-1"
    ></textarea>`}};t.styles=[c,h`
      :host {
        display: inline-block;
        font-family: var(--font-sans);
      }
      :host([disabled]),
      :host([data-disabled]) {
        opacity: 0.5;
        pointer-events: none;
      }
    `];o([u({type:Number})],t.prototype,"rows",2);o([u({type:String})],t.prototype,"value",2);o([u({type:String})],t.prototype,"placeholder",2);t=o([d("theme-textarea")],t);
