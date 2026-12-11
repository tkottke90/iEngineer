import{a as y,i as A,b as v}from"./lit-element-De-BZKnp.js";import{n as p,t as g,a as k}from"./theme-styles-8LjLTjjR.js";var x=Object.defineProperty,m=(l,t,s,r)=>{for(var e=void 0,i=l.length-1,o;i>=0;i--)(o=l[i])&&(e=o(t,s,e)||e);return e&&x(t,s,e),e};const a="theme-input, theme-select, theme-textarea, input, select, textarea",c='theme-input[type="radio"], input[type="radio"]',n="data-field-label",u="data-field-role";function h(l){return!l.matches(a)&&l.querySelector(c)!==null}class d extends y{constructor(){super(...arguments),this.label="",this.for="",this.control=null}get labelledControl(){return this.control}disconnectedCallback(){super.disconnectedCallback(),this.release()}updated(t){super.updated(t),this.link()}findControl(){var s;if(this.for){const r=this.getRootNode(),e=(s=r.getElementById)==null?void 0:s.call(r,this.for);if(e)return e}const t=this.renderRoot.querySelector("slot");for(const r of(t==null?void 0:t.assignedElements({flatten:!0}))??[]){const e=r.matches(a)?r:r.querySelector(a);if(e)return e.matches(c)?r!==e&&r.localName!=="label"?r:null:e}return null}link(){const t=this.findControl();if(t!==this.control&&this.release(),this.control=t,!t)return;const s=this.label.trim(),r=t.hasAttribute(n);(t.hasAttribute("aria-label")||t.hasAttribute("aria-labelledby"))&&!r||(s?(t.setAttribute("aria-label",s),t.setAttribute(n,""),h(t)&&!t.hasAttribute("role")&&(t.setAttribute("role","radiogroup"),t.setAttribute(u,""))):r&&b(t))}release(){const t=this.control;t!=null&&t.hasAttribute(n)&&b(t),this.control=null}onLabelClick(){var r;const t=this.control;if(!t)return;if(h(t)){const e=[...t.querySelectorAll(c)];(r=e.find(i=>i.checked)??e[0])==null||r.focus();return}const s=t.getAttribute("type")??t.type;s==="checkbox"||s==="radio"?t.click():t.focus()}}m([p({type:String})],d.prototype,"label");m([p({type:String})],d.prototype,"for");function b(l){l.removeAttribute("aria-label"),l.removeAttribute(n),l.hasAttribute(u)&&(l.removeAttribute("role"),l.removeAttribute(u))}var C=Object.getOwnPropertyDescriptor,O=(l,t,s,r)=>{for(var e=r>1?void 0:r?C(t,s):t,i=l.length-1,o;i>=0;i--)(o=l[i])&&(e=o(e)||e);return e};let f=class extends d{render(){return v`
      <div class="field font-sans flex flex-col gap-1.5">
        <label
          @click=${this.onLabelClick}
          class="text-text-muted text-xs font-semibold tracking-widest uppercase"
          >${this.label}</label
        >
        <slot @slotchange=${this.link}></slot>
      </div>
    `}};f.styles=[g,A`
      :host {
        display: block;
      }
    `];f=O([k("theme-field")],f);
