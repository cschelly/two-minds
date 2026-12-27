import { FAQ } from "@/lib/faq";

export default function Faq() {
  return (
    <section className="card faq" id="faq" aria-labelledby="faq-h">
      <h2 id="faq-h">Questions and answers</h2>
      {FAQ.map((item) => (
        <div key={item.question}>
          <h3>{item.question}</h3>
          <p>{item.answer}</p>
        </div>
      ))}
    </section>
  );
}
