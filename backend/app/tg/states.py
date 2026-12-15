from aiogram.fsm.state import State, StatesGroup


class BookSt(StatesGroup):
    phone = State()  # data: book={i, k}


class FeedbackSt(StatesGroup):
    text = State()


class SurveySt(StatesGroup):
    csat_comment = State()
    nps_comment = State()


class AdminSt(StatesGroup):
    reply_text = State()       # data: dialog_id
    reply_confirm = State()    # data: dialog_id, draft
    patient_search = State()
    note_text = State()        # data: patient_id
    pref_time = State()        # data: patient_id
    tag_new = State()          # data: patient_id
    link_chat = State()        # data: patient_id
    source_label = State()     # data: category
    tester_id = State()
    staff_signature = State()  # data: staff_id
    text_edit = State()        # data: tx_key; потім tx_draft
